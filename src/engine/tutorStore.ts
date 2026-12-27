// Offline local storage mirror of `crates/chess-store`:
// - Spaced review schedule: 1, 3, 7, and 21 days (reset to day 1 on a miss)
// - Confidence ratings storing movePath, lessonVersion, hintsUsed, firstAttempt
// - Calibration strictly counts ONLY `firstAttempt === true`
// - Phase 5: Live-game plan recognition guesses over time + live-game confidence ratings

import { PlanKind } from './types';

export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 21] as const;
const MS_PER_DAY = 86_400_000;
const STORAGE_KEY = 'kingcraft_tutor_profile_v1';
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export type ConfidenceLevel = 'low' | 'medium' | 'high';
export type ExerciseKind =
  | 'lesson-move'
  | 'lookahead-level1'
  | 'lookahead-level2'
  | 'live-game-plan'
  | 'live-game-move';

export interface ReviewEntry {
  lessonId: string;
  lessonVersion: number;
  stageIndex: number; // 0..3 -> 1, 3, 7, 21 days
  nextDueIso: string;
  lastReviewedIso: string;
  streak: number;
  totalPasses: number;
  totalMisses: number;
}

export interface ConfidenceRecord {
  id: string;
  lessonId: string;
  lessonVersion: number;
  exerciseKind: ExerciseKind;
  movePath: string[];
  hintsUsed: number;
  firstAttempt: boolean;
  rating: ConfidenceLevel;
  correct: boolean;
  capturedTargets?: string[];
  predictedReplySan?: string;
  timestampIso: string;
}

export interface UnlistedMoveLogEntry {
  lessonId: string;
  movePath: string[];
  san: string;
  timestampIso: string;
}

export interface PlanGuessRecord {
  gameId: string;
  guessedPlan: PlanKind;
  actualDominantPlan: PlanKind;
  correct: boolean;
  confidence: ConfidenceLevel;
  firstAttempt: boolean;
  timestampIso: string;
}

export interface TutorProfile {
  schemaVersion: 1;
  reviews: ReviewEntry[];
  confidenceLog: ConfidenceRecord[];
  unlistedMovesLog: UnlistedMoveLogEntry[];
  planGuesses: PlanGuessRecord[];
}

export function defaultTutorProfile(): TutorProfile {
  return {
    schemaVersion: 1,
    reviews: [],
    confidenceLog: [],
    unlistedMovesLog: [],
    planGuesses: [],
  };
}

export function loadTutorProfile(): TutorProfile {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultTutorProfile();
    const parsed = JSON.parse(raw);
    if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.reviews)) {
      return {
        schemaVersion: 1,
        reviews: parsed.reviews,
        confidenceLog: Array.isArray(parsed.confidenceLog) ? parsed.confidenceLog : [],
        unlistedMovesLog: Array.isArray(parsed.unlistedMovesLog) ? parsed.unlistedMovesLog : [],
        planGuesses: Array.isArray(parsed.planGuesses) ? parsed.planGuesses : [],
      };
    }
  } catch {
    // Fall back safely on corrupt storage
  }
  return defaultTutorProfile();
}

export function persistTutorProfile(profile: TutorProfile): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

/** Strict persistence used by atomic backup imports: throws if storage write fails. */
export function persistTutorProfileStrict(profile: TutorProfile): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
}

export function recordLessonReview(
  profile: TutorProfile,
  lessonId: string,
  lessonVersion: number,
  passed: boolean,
  nowMs = Date.now()
): TutorProfile {
  const existing = profile.reviews.find((r) => r.lessonId === lessonId);
  let stageIndex = 0;
  let streak = 0;
  let totalPasses = existing?.totalPasses ?? 0;
  let totalMisses = existing?.totalMisses ?? 0;

  if (passed) {
    stageIndex = existing
      ? Math.min(existing.stageIndex + 1, REVIEW_INTERVALS_DAYS.length - 1)
      : 0;
    streak = (existing?.streak ?? 0) + 1;
    totalPasses += 1;
  } else {
    // Reset to day 1 on a miss (`INTEGRATION_ADDENDUM.md` §4)
    stageIndex = 0;
    streak = 0;
    totalMisses += 1;
  }

  const intervalDays = REVIEW_INTERVALS_DAYS[stageIndex];
  const updated: ReviewEntry = {
    lessonId,
    lessonVersion,
    stageIndex,
    nextDueIso: new Date(nowMs + intervalDays * MS_PER_DAY).toISOString(),
    lastReviewedIso: new Date(nowMs).toISOString(),
    streak,
    totalPasses,
    totalMisses,
  };

  const nextReviews = existing
    ? profile.reviews.map((r) => (r.lessonId === lessonId ? updated : r))
    : [...profile.reviews, updated];

  const next: TutorProfile = { ...profile, reviews: nextReviews };
  persistTutorProfile(next);
  return next;
}

export function appendConfidenceRecord(
  profile: TutorProfile,
  record: Omit<ConfidenceRecord, 'id' | 'timestampIso'>
): TutorProfile {
  const full: ConfidenceRecord = {
    ...record,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestampIso: new Date().toISOString(),
  };
  const next: TutorProfile = {
    ...profile,
    confidenceLog: [full, ...profile.confidenceLog].slice(0, 500),
  };
  persistTutorProfile(next);
  return next;
}

export function appendUnlistedMoveLog(
  profile: TutorProfile,
  lessonId: string,
  movePath: string[],
  san: string
): TutorProfile {
  const entry: UnlistedMoveLogEntry = {
    lessonId,
    movePath,
    san,
    timestampIso: new Date().toISOString(),
  };
  const next: TutorProfile = {
    ...profile,
    unlistedMovesLog: [entry, ...profile.unlistedMovesLog].slice(0, 200),
  };
  persistTutorProfile(next);
  return next;
}

/**
 * Records a post-game opponent-plan guess and mirrors it into the shared
 * first-attempt-only confidence calibration log (`live-game-plan`).
 */
export function recordPlanGuess(
  profile: TutorProfile,
  params: {
    gameId: string;
    guessedPlan: PlanKind;
    actualDominantPlan: PlanKind;
    confidence: ConfidenceLevel;
    movePath: string[];
  }
): { profile: TutorProfile; guess: PlanGuessRecord } {
  const alreadyGuessed = profile.planGuesses.some((g) => g.gameId === params.gameId);
  const firstAttempt = !alreadyGuessed;
  const correct = params.guessedPlan === params.actualDominantPlan;
  const nowIso = new Date().toISOString();

  const guess: PlanGuessRecord = {
    gameId: params.gameId,
    guessedPlan: params.guessedPlan,
    actualDominantPlan: params.actualDominantPlan,
    correct,
    confidence: params.confidence,
    firstAttempt,
    timestampIso: nowIso,
  };

  const withGuess: TutorProfile = {
    ...profile,
    planGuesses: [...profile.planGuesses, guess].slice(-200),
  };

  const withConfidence = appendConfidenceRecord(withGuess, {
    lessonId: `game:${params.gameId}`,
    lessonVersion: 1,
    exerciseKind: 'live-game-plan',
    movePath: params.movePath.slice(0, 40),
    hintsUsed: 0,
    firstAttempt,
    rating: params.confidence,
    correct,
  });

  return { profile: withConfidence, guess };
}

export interface PlanRecognitionSummary {
  totalFirstGuesses: number;
  correctFirstGuesses: number;
  overallPct: number | null;
  recentFiveTotal: number;
  recentFiveCorrect: number;
  recentFivePct: number | null;
}

/** Tracks whether the player names the opponent's plan more often over time (strictly firstAttempt === true). */
export function summarizePlanRecognition(guesses: PlanGuessRecord[]): PlanRecognitionSummary {
  const firsts = guesses.filter((g) => g.firstAttempt);
  const total = firsts.length;
  const correct = firsts.filter((g) => g.correct).length;
  const recent = firsts.slice(-5);
  const recentTotal = recent.length;
  const recentCorrect = recent.filter((g) => g.correct).length;

  return {
    totalFirstGuesses: total,
    correctFirstGuesses: correct,
    overallPct: total === 0 ? null : Math.round((correct * 100) / total),
    recentFiveTotal: recentTotal,
    recentFiveCorrect: recentCorrect,
    recentFivePct: recentTotal === 0 ? null : Math.round((recentCorrect * 100) / recentTotal),
  };
}

export interface CalibrationBucket {
  totalFirstAttempts: number;
  correctFirstAttempts: number;
  accuracyPct: number | null;
}

export interface CalibrationSummary {
  low: CalibrationBucket;
  medium: CalibrationBucket;
  high: CalibrationBucket;
  ignoredRetryCount: number;
}

/** Calibration strictly counts ONLY `firstAttempt === true` records (`INTEGRATION_ADDENDUM.md` §4). */
export function summarizeCalibration(records: ConfidenceRecord[]): CalibrationSummary {
  const counts: Record<ConfidenceLevel, { total: number; correct: number }> = {
    low: { total: 0, correct: 0 },
    medium: { total: 0, correct: 0 },
    high: { total: 0, correct: 0 },
  };
  let ignoredRetryCount = 0;

  for (const r of records) {
    if (!r.firstAttempt) {
      ignoredRetryCount++;
      continue;
    }
    counts[r.rating].total++;
    if (r.correct) counts[r.rating].correct++;
  }

  const toBucket = (c: { total: number; correct: number }): CalibrationBucket => ({
    totalFirstAttempts: c.total,
    correctFirstAttempts: c.correct,
    accuracyPct: c.total === 0 ? null : Math.round((c.correct * 100) / c.total),
  });

  return {
    low: toBucket(counts.low),
    medium: toBucket(counts.medium),
    high: toBucket(counts.high),
    ignoredRetryCount,
  };
}

export function exportTutorProfileJson(profile: TutorProfile): string {
  return JSON.stringify(profile, null, 2);
}

const VALID_CONFIDENCE_LEVELS = new Set<string>(['low', 'medium', 'high']);
const VALID_EXERCISE_KINDS = new Set<string>([
  'lesson-move',
  'lookahead-level1',
  'lookahead-level2',
  'live-game-plan',
  'live-game-move',
]);
const VALID_PLAN_KINDS = new Set<string>(['open-file', 'attack-king', 'push-passed-pawn']);

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function isValidReviewEntry(item: unknown): item is ReviewEntry {
  if (!item || typeof item !== 'object') return false;
  const r = item as Record<string, unknown>;
  return (
    typeof r.lessonId === 'string' && r.lessonId.length > 0 &&
    isNonNegativeInt(r.lessonVersion) && r.lessonVersion >= 1 &&
    isNonNegativeInt(r.stageIndex) && r.stageIndex < REVIEW_INTERVALS_DAYS.length &&
    typeof r.nextDueIso === 'string' && r.nextDueIso.length > 0 &&
    typeof r.lastReviewedIso === 'string' && r.lastReviewedIso.length > 0 &&
    isNonNegativeInt(r.streak) &&
    isNonNegativeInt(r.totalPasses) &&
    isNonNegativeInt(r.totalMisses)
  );
}

function isValidConfidenceRecord(item: unknown): item is ConfidenceRecord {
  if (!item || typeof item !== 'object') return false;
  const c = item as Record<string, unknown>;
  return (
    typeof c.id === 'string' && c.id.length > 0 &&
    typeof c.lessonId === 'string' && c.lessonId.length > 0 &&
    isNonNegativeInt(c.lessonVersion) && c.lessonVersion >= 1 &&
    typeof c.exerciseKind === 'string' && VALID_EXERCISE_KINDS.has(c.exerciseKind) &&
    isStringArray(c.movePath) &&
    isNonNegativeInt(c.hintsUsed) &&
    typeof c.firstAttempt === 'boolean' &&
    typeof c.rating === 'string' && VALID_CONFIDENCE_LEVELS.has(c.rating) &&
    typeof c.correct === 'boolean' &&
    typeof c.timestampIso === 'string' && c.timestampIso.length > 0 &&
    (c.capturedTargets === undefined || isStringArray(c.capturedTargets)) &&
    (c.predictedReplySan === undefined || typeof c.predictedReplySan === 'string')
  );
}

function isValidUnlistedMoveLogEntry(item: unknown): item is UnlistedMoveLogEntry {
  if (!item || typeof item !== 'object') return false;
  const u = item as Record<string, unknown>;
  return (
    typeof u.lessonId === 'string' && u.lessonId.length > 0 &&
    isStringArray(u.movePath) &&
    typeof u.san === 'string' && u.san.length > 0 &&
    typeof u.timestampIso === 'string' && u.timestampIso.length > 0
  );
}

export function isValidPlanGuessRecord(item: unknown): item is PlanGuessRecord {
  if (!item || typeof item !== 'object') return false;
  const g = item as Record<string, unknown>;
  return (
    typeof g.gameId === 'string' && g.gameId.length > 0 &&
    typeof g.guessedPlan === 'string' && VALID_PLAN_KINDS.has(g.guessedPlan) &&
    typeof g.actualDominantPlan === 'string' && VALID_PLAN_KINDS.has(g.actualDominantPlan) &&
    typeof g.correct === 'boolean' &&
    typeof g.confidence === 'string' && VALID_CONFIDENCE_LEVELS.has(g.confidence) &&
    typeof g.firstAttempt === 'boolean' &&
    typeof g.timestampIso === 'string' && g.timestampIso.length > 0
  );
}

/**
 * Pure validation of a TutorProfile object (no side effects / no storage writes).
 * Validates schema version and every record across all four arrays.
 */
export function validateTutorProfile(
  input: unknown
): { ok: true; profile: TutorProfile } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Invalid KingCraft tutor profile schema.' };
  }
  const parsed = input as Record<string, unknown>;
  if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.reviews)) {
    return { ok: false, error: 'Invalid KingCraft tutor profile schema.' };
  }
  if (!parsed.reviews.every(isValidReviewEntry)) {
    return { ok: false, error: 'Tutor profile contains an invalid review record.' };
  }

  if (parsed.confidenceLog !== undefined && !Array.isArray(parsed.confidenceLog)) {
    return { ok: false, error: 'Tutor profile confidenceLog must be an array.' };
  }
  const confidenceLog = parsed.confidenceLog ?? [];
  if (!confidenceLog.every(isValidConfidenceRecord)) {
    return { ok: false, error: 'Tutor profile contains an invalid confidence record.' };
  }

  if (parsed.unlistedMovesLog !== undefined && !Array.isArray(parsed.unlistedMovesLog)) {
    return { ok: false, error: 'Tutor profile unlistedMovesLog must be an array.' };
  }
  const unlistedMovesLog = parsed.unlistedMovesLog ?? [];
  if (!unlistedMovesLog.every(isValidUnlistedMoveLogEntry)) {
    return { ok: false, error: 'Tutor profile contains an invalid unlisted-move record.' };
  }

  if (parsed.planGuesses !== undefined && !Array.isArray(parsed.planGuesses)) {
    return { ok: false, error: 'Tutor profile planGuesses must be an array.' };
  }
  const planGuesses = parsed.planGuesses ?? [];
  if (!planGuesses.every(isValidPlanGuessRecord)) {
    return { ok: false, error: 'Tutor profile contains an invalid plan-guess record.' };
  }

  return {
    ok: true,
    profile: {
      schemaVersion: 1,
      reviews: parsed.reviews,
      confidenceLog,
      unlistedMovesLog,
      planGuesses,
    },
  };
}

export function parseTutorProfileJson(
  raw: string
): { ok: true; profile: TutorProfile } | { ok: false; error: string } {
  if (raw.length > MAX_IMPORT_BYTES) {
    return { ok: false, error: 'Profile JSON exceeds 2 MB safety cap.' };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return validateTutorProfile(parsed);
  } catch {
    return { ok: false, error: 'Malformed JSON file.' };
  }
}

export function importTutorProfileJson(
  raw: string
): { ok: true; profile: TutorProfile } | { ok: false; error: string } {
  const res = parseTutorProfileJson(raw);
  if (!res.ok) return res;
  try {
    persistTutorProfileStrict(res.profile);
  } catch {
    return { ok: false, error: 'Could not persist tutor profile to local storage.' };
  }
  return res;
}
