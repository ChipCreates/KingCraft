import React from 'react';
import { BookOpen, GraduationCap, ShieldCheck, Swords, Target } from 'lucide-react';

const SECTIONS = [
  {
    Icon: Swords,
    title: 'Play',
    body: 'Seven opponent tiers from Novice to Master, each with a personality — attacker, positional, endgame grinder, trickster. Real clocks with Fischer increments, drag-and-drop or click-to-move, right-click arrows, wooden move sounds, and post-game review with accuracy and turning points.',
  },
  {
    Icon: ShieldCheck,
    title: 'An opponent that confesses',
    body: 'Most chess bots explain themselves with plausible-sounding text. KingCraft proves it: every planned move is dual-run against the engine baseline, and the honesty log records when a plan actually changed the move and exactly how much evaluation was given up (capped at 75 centipawns). If the plan did not matter, the log says so.',
  },
  {
    Icon: GraduationCap,
    title: 'Learn',
    body: '64 lessons across Basics, Openings, Middlegame, and Endgames — tactics, traps and how to survive them, techniques, and gotchas. Before you move, rate your confidence; the calibration trainer shows whether your certainty matches your accuracy, and Look-Ahead Levels teach you to calculate one move deeper than feels comfortable.',
  },
  {
    Icon: Target,
    title: 'Train',
    body: 'Rated puzzles mined from historic master games, a mistake trainer that turns your own blunders into spaced-repetition cards (1/3/7/21-day schedule), an opening explorer with a personal repertoire, and a progress dashboard that tracks accuracy, weak themes, and calibration over time.',
  },
  {
    Icon: BookOpen,
    title: 'Historic games',
    body: '80 masterpieces from 1834 to the computer age. Replay them move by move, guess the master\u2019s move at the critical moment, or spar from any position against the engine.',
  },
];

export const AboutView: React.FC = () => (
  <div className="max-w-3xl mx-auto space-y-5 py-2">
    <header className="text-center space-y-2">
      <img
        src={`${import.meta.env.BASE_URL}pwa-192x192.png`}
        alt="KingCraft"
        className="w-20 h-20 mx-auto rounded-2xl border border-[#2B3B59]"
      />
      <h1 className="text-2xl font-semibold text-[#F2F5FA]">KingCraft</h1>
      <p className="text-sm text-[#B4C0D4] max-w-xl mx-auto leading-relaxed">
        Sovereign, offline-first chess. A clean-room Rust engine, a tutor
        that checks its own honesty, and eighty games of chess history —
        running entirely on your device. No ads, no accounts, no
        subscriptions, no tracking. Your games live in a local SQLite
        database and never leave the machine.
      </p>
      <p className="font-mono text-xs text-[#8E9FB9]">Version 0.1.0 · MIT License</p>
    </header>

    <section aria-label="How to play" className="bg-[#111B2E] border border-[#2B3B59] rounded-xl px-5 py-4 space-y-2">
      <h2 className="text-sm font-semibold text-[#E5B84B]">How to play</h2>
      <ol className="list-decimal list-inside text-sm text-[#D3DCEB] space-y-1.5 leading-relaxed">
        <li>Pick a tier and personality in Play, choose your color and clock, and move by dragging, clicking, or typing SAN/UCI (e.g. <span className="font-mono">Nf3</span> or <span className="font-mono">g1f3</span>).</li>
        <li>Right-click-drag draws arrows; right-click marks squares. Premoves can be enabled in Settings.</li>
        <li>After the game, open Review to see accuracy, classifications, and the turning points — then send your mistakes to the Train tab.</li>
        <li>New to chess? Start in Learn with Basics, and rate your confidence honestly before each move.</li>
      </ol>
    </section>

    {SECTIONS.map(({ Icon, title, body }) => (
      <section key={title} className="bg-[#111B2E] border border-[#2B3B59] rounded-xl px-5 py-4 flex gap-4">
        <Icon className="w-5 h-5 text-[#E5B84B] shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-[#F2F5FA]">{title}</h2>
          <p className="text-sm text-[#B4C0D4] leading-relaxed">{body}</p>
        </div>
      </section>
    ))}

    <section aria-label="Dedication" className="text-center space-y-1 py-2">
      <p className="text-sm text-[#D3DCEB] italic">For David Jacobs, who loved this game.</p>
      <p className="text-xs text-[#8E9FB9] max-w-md mx-auto leading-relaxed">
        Every board set up is an invitation: to think deeply, to be bold, to begin again.
      </p>
      <p className="text-xs text-[#8E9FB9] max-w-md mx-auto leading-relaxed">
        Some chairs stay empty, but the game goes on, and so does what you brought to it.
        This one was built with your seat in mind.
      </p>
      <p className="text-sm text-[#E5B84B] italic">Your move, David.</p>
    </section>

    <footer className="text-center text-xs text-[#8E9FB9] space-y-1 pb-4">
      <p>
        Built by Chip Spencer ·{' '}
        <a className="text-[#E5B84B] hover:underline" href="https://github.com/ChipCreates/KingCraft" target="_blank" rel="noreferrer">
          Source on GitHub
        </a>{' '}
        ·{' '}
        <a className="text-[#E5B84B] hover:underline" href="https://greyharbor.net/" target="_blank" rel="noreferrer">
          Grey Harbor
        </a>
      </p>
      <p>Engine and app MIT · Lessons CC BY-SA 4.0 · Fonts SIL OFL 1.1 · Historic game scores public domain</p>
    </footer>
  </div>
);
