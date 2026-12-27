import { useEffect, useMemo, useState } from 'react';
import { ChessBoard } from './ChessBoard';
import {
  legalMoves,
  makeMove,
  moveToSan,
  parseFen,
  parseSan,
  Position,
  startPosition,
  toFen,
} from '../engine/core';
import { listBookMoves } from '../engine/bookData';
import { loadSavedGamesAsync } from '../engine/storage';
import { loadTutorProfile } from '../engine/tutorStore';
import {
  addMistakes,
  addRepertoireMove,
  dueSrs,
  extractMistakes,
  loadTrainingProfile,
  MistakeCard,
  nextPuzzle,
  persistTrainingProfile,
  PUZZLES,
  Puzzle,
  PuzzleTheme,
  recordPuzzleResult,
  recordRepertoireResult,
  removeRepertoireMove,
  repertoireDrillQueue,
  repertoireNextDueIso,
  scheduleSrs,
  summarizeProgress,
  TrainingProfile,
} from '../engine/training';
import { engineWorkerClient } from '../engine/workerClient';

type TrainTab = 'puzzles' | 'mistakes' | 'openings' | 'repertoire' | 'progress';
const THEMES: (PuzzleTheme | 'all')[] = [
  'all', 'mate', 'capture', 'check', 'promotion', 'endgame', 'tactic',
];

function posFromFen(fen: string): Position {
  const parsed = parseFen(fen);
  return parsed.ok ? parsed.position : startPosition();
}

export function TrainView() {
  const [tab, setTab] = useState<TrainTab>('puzzles');
  const [profile, setProfile] = useState<TrainingProfile>(() => loadTrainingProfile());

  const update = (next: TrainingProfile) => {
    setProfile(next);
    persistTrainingProfile(next);
  };

  return (
    <div className="max-w-[1100px] mx-auto px-4 py-6">
      <div className="flex flex-wrap gap-2 mb-5" role="tablist" aria-label="Training">
        {(
          [
            ['puzzles', `Puzzles (${PUZZLES.length})`],
            ['mistakes', `Mistake Trainer (${dueSrs(profile, 'mistake').length} due)`],
            ['openings', 'Openings'],
            ['repertoire', `Repertoire (${repertoireDrillQueue(profile).length} due)`],
            ['progress', 'Progress'],
          ] as [TrainTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`px-4 py-2 rounded-lg font-semibold text-sm ${
              tab === id
                ? 'bg-[#E5B84B] text-[#0B1220]'
                : 'bg-[#16233C] text-[#F2F5FA] border border-[#2B3B59]'
            }`}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto text-sm text-[#9BB4D8] self-center">
          Puzzle rating <strong className="text-[#E5B84B]">{profile.puzzleRating}</strong>
        </span>
      </div>
      {tab === 'puzzles' && <PuzzleTrainer profile={profile} update={update} />}
      {tab === 'mistakes' && <MistakeTrainer profile={profile} update={update} />}
      {tab === 'openings' && <OpeningExplorer profile={profile} update={update} />}
      {tab === 'repertoire' && <RepertoireTrainer profile={profile} update={update} />}
      {tab === 'progress' && <ProgressDashboard profile={profile} />}
    </div>
  );
}

function useBoardPlay(
  fen: string,
  solutionSan: string[],
  onDone: (solved: boolean) => void
) {
  const [pos, setPos] = useState<Position>(() => posFromFen(fen));
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    setPos(posFromFen(fen));
    setStep(0);
    setSelected(null);
    setMessage('');
    setFinished(false);
  }, [fen]);

  const legal = useMemo(() => legalMoves(pos), [pos]);
  const flipped = posFromFen(fen).sideToMove === 'b';

  const tryMove = (from: number, to: number) => {
    if (finished) return;
    const mv = legal.find(
      (m) => m.from === from && m.to === to && (!m.promotion || m.promotion === 'q')
    );
    if (!mv) {
      setSelected(to);
      return;
    }
    const san = moveToSan(pos, mv);
    const expected = solutionSan[step];
    const strip = (s: string) => s.replace(/[+#]$/, '');
    if (strip(san) !== strip(expected)) {
      setMessage(`Not the move — ${san} misses it. The solution starts ${expected}.`);
      setFinished(true);
      onDone(false);
      return;
    }
    let nextPos = makeMove(pos, mv);
    let nextStep = step + 1;
    if (nextStep >= solutionSan.length) {
      setPos(nextPos);
      setStep(nextStep);
      setMessage('Solved. Clean calculation.');
      setFinished(true);
      onDone(true);
      return;
    }
    const reply = parseSan(nextPos, solutionSan[nextStep]);
    if (reply) {
      nextPos = makeMove(nextPos, reply);
      nextStep += 1;
    }
    setPos(nextPos);
    setStep(nextStep);
    setSelected(null);
    setMessage(nextStep >= solutionSan.length ? 'Solved.' : 'Correct. Keep going.');
    if (nextStep >= solutionSan.length) {
      setFinished(true);
      onDone(true);
    }
  };

  const onSquareClick = (sq: number) => {
    if (selected === null) {
      setSelected(sq);
    } else if (selected === sq) {
      setSelected(null);
    } else {
      tryMove(selected, sq);
    }
  };

  return { pos, legal, selected, message, finished, flipped, onSquareClick, tryMove };
}

function PuzzleTrainer({
  profile,
  update,
}: {
  profile: TrainingProfile;
  update: (p: TrainingProfile) => void;
}) {
  const [theme, setTheme] = useState<PuzzleTheme | 'all'>('all');
  const [puzzle, setPuzzle] = useState<Puzzle | null>(() => nextPuzzle(profile));
  const [result, setResult] = useState<boolean | null>(null);

  const board = useBoardPlay(puzzle?.fen ?? '', puzzle?.solutionSan ?? [], (solved) => {
    if (puzzle && result === null) {
      setResult(solved);
      update(recordPuzzleResult(profile, puzzle, solved));
    }
  });

  const next = (t: PuzzleTheme | 'all' = theme) => {
    setResult(null);
    setPuzzle(nextPuzzle(loadTrainingProfile(), t === 'all' ? undefined : t, Date.now()));
  };

  if (!puzzle) return <p>No puzzles available for this theme yet.</p>;
  return (
    <div className="flex flex-col lg:flex-row gap-6">
      <div className="flex-1 max-w-[560px]">
        <ChessBoard
          position={board.pos}
          legalMoves={board.legal}
          selectedSquare={board.selected}
          flipped={board.flipped}
          onSquareClick={board.onSquareClick}
          onPieceDrop={board.tryMove}
          interactive={!board.finished}
          maxWidthClass="max-w-[560px]"
        />
      </div>
      <div className="flex-1 space-y-4">
        <div className="flex flex-wrap gap-2" aria-label="Puzzle themes">
          {THEMES.map((t) => (
            <button
              key={t}
              onClick={() => {
                setTheme(t);
                next(t);
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize ${
                theme === t ? 'bg-[#E5B84B] text-[#0B1220]' : 'bg-[#16233C] border border-[#2B3B59]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <p className="text-[#9BB4D8] text-sm">
          {board.flipped ? 'Black' : 'White'} to move · Rated {puzzle.rating} ·{' '}
          {puzzle.themes.join(', ')}
          <br />
          <span className="text-xs">{puzzle.source}</span>
        </p>
        <p aria-live="polite" className="min-h-[24px] font-medium">
          {board.message}
        </p>
        <button
          onClick={() => next()}
          className="px-5 py-2.5 rounded-lg bg-[#E5B84B] text-[#0B1220] font-bold"
        >
          Next puzzle
        </button>
        <p className="text-xs text-[#9BB4D8]">
          Solved {profile.puzzlesSolved} · Failed {profile.puzzlesFailed} · Reviews due{' '}
          {dueSrs(profile, 'puzzle').length}
        </p>
      </div>
    </div>
  );
}

function MistakeTrainer({
  profile,
  update,
}: {
  profile: TrainingProfile;
  update: (p: TrainingProfile) => void;
}) {
  const [status, setStatus] = useState('');
  const [card, setCard] = useState<MistakeCard | null>(null);
  const [result, setResult] = useState<boolean | null>(null);

  const due = dueSrs(profile, 'mistake');
  const activeCard =
    card ?? profile.mistakes.find((m) => m.id === due[0]?.id) ?? null;

  const board = useBoardPlay(
    activeCard?.fen ?? '',
    activeCard?.solutionSan ?? [],
    (solved) => {
      if (activeCard && result === null) {
        setResult(solved);
        update(scheduleSrs(profile, activeCard.id, 'mistake', solved));
      }
    }
  );

  const scanArchive = async () => {
    setStatus('Scanning your archived games for mistakes…');
    const games = await loadSavedGamesAsync();
    let next = profile;
    let found = 0;
    for (const game of games.slice(0, 20)) {
      if (!game.sanMoves || game.sanMoves.length === 0) continue;
      let pos = startPosition();
      const fens: string[] = [toFen(pos)];
      const ucis: string[] = [];
      for (const san of game.sanMoves) {
        const mv = parseSan(pos, san);
        if (!mv) break;
        ucis.push(`${'abcdefgh'[mv.from % 8]}${8 - Math.floor(mv.from / 8)}${'abcdefgh'[mv.to % 8]}${8 - Math.floor(mv.to / 8)}${mv.promotion ?? ''}`);
        pos = makeMove(pos, mv);
        fens.push(toFen(pos));
      }
      const report = await engineWorkerClient.requestGameReview({
        startFen: fens[0],
        uciMoves: ucis,
        seed: game.seed,
      });
      if (!report) continue;
      const cards = extractMistakes(game.id, game.playerColor, report, (ply) => fens[ply] ?? null);
      found += cards.length;
      next = addMistakes(next, cards);
    }
    update(next);
    setStatus(
      found > 0
        ? `Found ${found} mistake cards. They repeat on a 1/3/7/21-day schedule until they stick.`
        : 'No new mistakes found in your recent games. Play a game, then scan again.'
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <button
          onClick={scanArchive}
          className="px-5 py-2.5 rounded-lg bg-[#E5B84B] text-[#0B1220] font-bold"
        >
          Scan archived games
        </button>
        <span className="text-sm text-[#9BB4D8]">
          {profile.mistakes.length} cards · {due.length} due now
        </span>
      </div>
      <p aria-live="polite" className="text-sm text-[#9BB4D8]">{status}</p>
      {activeCard ? (
        <div className="flex flex-col lg:flex-row gap-6">
          <div className="flex-1 max-w-[560px]">
            <ChessBoard
              position={board.pos}
              legalMoves={board.legal}
              selectedSquare={board.selected}
              flipped={board.flipped}
              onSquareClick={board.onSquareClick}
              onPieceDrop={board.tryMove}
              interactive={!board.finished}
              maxWidthClass="max-w-[560px]"
            />
          </div>
          <div className="flex-1 space-y-3">
            <p className="text-[#9BB4D8] text-sm">
              From your game: you played <strong>{activeCard.playedSan}</strong> (
              {activeCard.classification}, −{(activeCard.cpLoss / 100).toFixed(1)}). Find the
              move you missed.
            </p>
            <p aria-live="polite" className="min-h-[24px] font-medium">{board.message}</p>
            <button
              onClick={() => {
                setCard(null);
                setResult(null);
              }}
              className="px-5 py-2.5 rounded-lg bg-[#16233C] border border-[#2B3B59] font-bold"
            >
              Next due card
            </button>
          </div>
        </div>
      ) : (
        <p className="text-[#9BB4D8]">
          No mistake cards due. Scan your archive after a game and your blunders become drills.
        </p>
      )}
    </div>
  );
}

function OpeningExplorer({
  profile,
  update,
}: {
  profile: TrainingProfile;
  update: (p: TrainingProfile) => void;
}) {
  const [pos, setPos] = useState<Position>(() => startPosition());
  const [history, setHistory] = useState<string[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const bookMoves = listBookMoves(pos);
  const fen = toFen(pos);
  const repertoireMove = profile.repertoire[fen];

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
    const mv = legalMoves(pos).find(
      (m) => m.from === selected && m.to === sq && (!m.promotion || m.promotion === 'q')
    );
    if (mv) play(moveToSan(pos, mv));
    else setSelected(sq);
  };

  return (
    <div className="flex flex-col lg:flex-row gap-6">
      <div className="flex-1 max-w-[560px]">
        <ChessBoard
          position={pos}
          legalMoves={legalMoves(pos)}
          selectedSquare={selected}
          onSquareClick={onSquareClick}
          interactive
          maxWidthClass="max-w-[560px]"
        />
        <div className="flex gap-2 mt-3">
          <button
            onClick={() => {
              setPos(startPosition());
              setHistory([]);
            }}
            className="px-4 py-2 rounded-lg bg-[#16233C] border border-[#2B3B59] text-sm font-semibold"
          >
            Reset
          </button>
          <span className="text-sm text-[#9BB4D8] self-center">{history.join(' ')}</span>
        </div>
      </div>
      <div className="flex-1 space-y-3">
        <h3 className="font-bold">Book moves</h3>
        {bookMoves.length === 0 && (
          <p className="text-sm text-[#9BB4D8]">Out of book — you are on your own here.</p>
        )}
        {bookMoves
          .slice()
          .sort((a, b) => b.weight - a.weight)
          .map((entry) => (
            <div key={entry.uci} className="flex items-center gap-3">
              <button
                onClick={() => play(entry.san)}
                className="px-3 py-1.5 rounded bg-[#16233C] border border-[#2B3B59] font-mono font-bold"
              >
                {entry.san}
              </button>
              <span className="text-sm text-[#9BB4D8]">
                {entry.opening} · weight {entry.weight}
              </span>
              <button
                onClick={() => update(addRepertoireMove(profile, fen, entry.san, entry.opening))}
                className="text-xs px-2 py-1 rounded bg-[#0B1220] border border-[#E5B84B]/50 text-[#E5B84B]"
              >
                {repertoireMove?.san === entry.san ? 'In repertoire ✓' : 'Add to repertoire'}
              </button>
            </div>
          ))}
        <p className="text-xs text-[#9BB4D8]">
          Repertoire positions saved: {Object.keys(profile.repertoire).length}. Drill them in the
          Repertoire tab — each position repeats on a 1/3/7/21-day spaced-repetition cycle until
          the move is automatic.
        </p>
      </div>
    </div>
  );
}

function RepertoireTrainer({
  profile,
  update,
}: {
  profile: TrainingProfile;
  update: (p: TrainingProfile) => void;
}) {
  const queue = repertoireDrillQueue(profile);
  const [currentFen, setCurrentFen] = useState<string | null>(null);
  const [result, setResult] = useState<boolean | null>(null);
  const saved = Object.values(profile.repertoire);
  const active =
    saved.find((e) => e.fen === currentFen) ?? queue[0] ?? null;

  const board = useBoardPlay(active?.fen ?? '', active ? [active.san] : [], (solved) => {
    if (active && result === null) {
      setResult(solved);
      update(recordRepertoireResult(profile, active.fen, solved));
    }
  });

  const next = () => {
    setResult(null);
    const fresh = repertoireDrillQueue(loadTrainingProfile());
    setCurrentFen(fresh.find((e) => e.fen !== active?.fen)?.fen ?? fresh[0]?.fen ?? null);
  };

  if (saved.length === 0) {
    return (
      <p className="text-[#9BB4D8]">
        No repertoire saved yet. Open the Openings tab, walk a book line, and tap
        “Add to repertoire” on the moves you want to own — they become drills here.
      </p>
    );
  }

  return (
    <div className="flex flex-col lg:flex-row gap-6">
      <div className="flex-1 max-w-[560px]">
        {active ? (
          <ChessBoard
            position={board.pos}
            legalMoves={board.legal}
            selectedSquare={board.selected}
            flipped={board.flipped}
            onSquareClick={board.onSquareClick}
            onPieceDrop={board.tryMove}
            interactive={!board.finished}
            maxWidthClass="max-w-[560px]"
          />
        ) : (
          <p className="text-[#9BB4D8]">
            Nothing due. Every saved position is scheduled — come back when the next
            review lands, or add more lines in Openings.
          </p>
        )}
      </div>
      <div className="flex-1 space-y-4">
        {active && (
          <>
            <p className="text-[#9BB4D8] text-sm">
              {board.flipped ? 'Black' : 'White'} to move · {active.opening}
              <br />
              <span className="text-xs">Play your repertoire move from memory.</span>
            </p>
            <p aria-live="polite" className="min-h-[24px] font-medium">
              {result === null
                ? board.message
                : result
                  ? `Correct — ${active.san}. Next review scheduled.`
                  : `That was ${active.san}. It returns tomorrow.`}
            </p>
            <div className="flex gap-2">
              <button
                onClick={next}
                className="px-5 py-2.5 rounded-lg bg-[#E5B84B] text-[#0B1220] font-bold"
              >
                Next due position
              </button>
              <button
                onClick={() => {
                  update(removeRepertoireMove(profile, active.fen));
                  setResult(null);
                  setCurrentFen(null);
                }}
                className="px-4 py-2.5 rounded-lg bg-[#16233C] border border-[#2B3B59] text-sm font-semibold"
              >
                Remove from repertoire
              </button>
            </div>
          </>
        )}
        <div>
          <h3 className="font-bold mb-2">
            Saved repertoire ({saved.length}) · {queue.length} due now
          </h3>
          <ul className="space-y-1 text-sm">
            {saved.map((entry) => {
              const dueIso = repertoireNextDueIso(profile, entry.fen);
              const due = !dueIso || Date.parse(dueIso) <= Date.now();
              return (
                <li key={entry.fen} className="flex justify-between gap-3">
                  <span className="text-[#9BB4D8]">
                    {entry.opening} — <strong className="text-[#F2F5FA]">{entry.san}</strong>
                  </span>
                  <span className={due ? 'text-[#E5B84B]' : 'text-[#9BB4D8]'}>
                    {due ? 'due now' : `due ${new Date(dueIso!).toLocaleDateString()}`}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

function ProgressDashboard({ profile }: { profile: TrainingProfile }) {
  const [summary, setSummary] = useState<ReturnType<typeof summarizeProgress> | null>(null);

  useEffect(() => {
    (async () => {
      const games = await loadSavedGamesAsync();
      setSummary(summarizeProgress(games, loadTutorProfile(), profile, {}));
    })();
  }, [profile]);

  if (!summary) return <p>Loading progress…</p>;
  const maxTrend = Math.max(100, ...summary.accuracyTrend.map((t) => t.accuracy));
  return (
    <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
      <StatCard title="Estimated rating" value={summary.estimatedRating?.toString() ?? '—'} sub={`Puzzle rating ${summary.puzzleRating}`} />
      <StatCard title="Games" value={String(summary.gamesPlayed)} sub={`${summary.wins}W · ${summary.draws}D · ${summary.losses}L`} />
      <StatCard title="Puzzles" value={`${summary.puzzlesSolved}/${summary.puzzlesSolved + summary.puzzlesFailed}`} sub="solved / attempted" />
      <StatCard title="Lessons mastered" value={String(summary.lessonsMastered)} sub={`${summary.lessonsDue} due for review`} />
      <StatCard title="Mistakes due" value={String(summary.mistakesDue)} sub="drill them in Mistake Trainer" />
      <div className="rounded-xl bg-[#101B30] border border-[#2B3B59] p-4">
        <h3 className="text-sm font-bold text-[#9BB4D8] mb-2">Confidence calibration</h3>
        {summary.calibration.map((c) => (
          <div key={c.level} className="flex justify-between text-sm py-0.5">
            <span className="capitalize">{c.level} confidence</span>
            <span>
              {c.count > 0 ? `${Math.round(c.accuracy * 100)}% right (${c.count})` : 'no data'}
            </span>
          </div>
        ))}
      </div>
      <div className="rounded-xl bg-[#101B30] border border-[#2B3B59] p-4 md:col-span-2">
        <h3 className="text-sm font-bold text-[#9BB4D8] mb-2">Weakest puzzle themes</h3>
        {summary.weakestThemes.length === 0 && (
          <p className="text-sm text-[#9BB4D8]">Solve a few puzzles and weak themes surface here.</p>
        )}
        {summary.weakestThemes.map((t) => (
          <div key={t.theme} className="flex justify-between text-sm py-0.5">
            <span className="capitalize">{t.theme}</span>
            <span>{Math.round(t.solveRate * 100)}% of {t.attempts}</span>
          </div>
        ))}
      </div>
      <div className="rounded-xl bg-[#101B30] border border-[#2B3B59] p-4">
        <h3 className="text-sm font-bold text-[#9BB4D8] mb-2">Accuracy trend</h3>
        {summary.accuracyTrend.length === 0 ? (
          <p className="text-sm text-[#9BB4D8]">Review a finished game to start the trend.</p>
        ) : (
          <svg viewBox={`0 0 100 40`} className="w-full h-16" role="img" aria-label="Accuracy trend chart">
            <polyline
              fill="none"
              stroke="#E5B84B"
              strokeWidth="1.5"
              points={summary.accuracyTrend
                .map(
                  (t, i) =>
                    `${(i / Math.max(1, summary.accuracyTrend.length - 1)) * 100},${40 - (t.accuracy / maxTrend) * 38}`
                )
                .join(' ')}
            />
          </svg>
        )}
      </div>
    </div>
  );
}

function StatCard({ title, value, sub }: { title: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl bg-[#101B30] border border-[#2B3B59] p-4">
      <h3 className="text-sm font-bold text-[#9BB4D8]">{title}</h3>
      <p className="text-3xl font-bold text-[#E5B84B] my-1">{value}</p>
      <p className="text-xs text-[#9BB4D8]">{sub}</p>
    </div>
  );
}
