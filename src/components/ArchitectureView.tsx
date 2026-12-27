import React from 'react';

const CRATE_LAYERS = [
  {
    name: 'chess-core',
    phase: 'Phase 1 · Complete',
    dependsOn: 'None (zero internal workspace dependencies)',
    responsibility:
      'FIDE Laws of Chess bitboards, Zobrist hashing, legal moves, FEN, SAN, perft, game-end conditions.',
  },
  {
    name: 'chess-engine',
    phase: 'Phase 2 · Complete',
    dependsOn: 'chess-core',
    responsibility:
      'Stateless iterative deepening alpha-beta search, TT, quiescence, seeded tie-breaking, separated EvalTerms.',
  },
  {
    name: 'chess-cli',
    phase: 'Phase 5 · Complete',
    dependsOn: 'chess-core, chess-engine, chess-opponent, chess-tutor',
    responsibility:
      'Perft runner, FEN/PGN validators, self-play, plan-self-play honesty audit, dev-only --stockfish check, and check-lessons auditor.',
  },
  {
    name: 'chess-opponent',
    phase: 'Phase 5 · Complete',
    dependsOn: 'chess-core, chess-engine',
    responsibility:
      '5 calibrated levels plus 3 confessed plans (open-file, attack-king, push-passed-pawn) with separate target, 8-ply hold cooldown, abandon rules, and dual-run honesty log (maxPlanEvalSacrificeCp = 75).',
  },
  {
    name: 'chess-wasm',
    phase: 'Phase 5 · Complete',
    dependsOn: 'chess-core, chess-engine, chess-opponent, chess-tutor, chess-store',
    responsibility:
      'Single serializable front-end interface bridge (including bot_move_with_plan) paired with Web Worker execution so search never freezes the board.',
  },
  {
    name: 'chess-store',
    phase: 'Phase 5 · Complete',
    dependsOn: 'chess-core',
    responsibility:
      'Offline versioned profile, 1/3/7/21-day spaced review, companion plan JSON beside PGNs, over-time plan recognition tracking, firstAttempt-only confidence calibration, and JSON export/import.',
  },
  {
    name: 'chess-tutor',
    phase: 'Phase 4 · Complete',
    dependsOn: 'chess-core, chess-engine (never chess-opponent)',
    responsibility:
      'Lesson Schema v1 branching lessons (1 per stage, CC BY-SA 4.0), Look-Ahead Levels 1 & 2 (level2MarginCp = 30), and unlisted close-move lesson auditing.',
  },
];

const INVARIANTS = [
  {
    title: 'Stateless Engine Contract',
    detail:
      'search(&Position, SearchLimits, seed: u64) -> SearchResult allocates its own fixed-size TT per call and returns all scored legal candidates. Identical inputs always yield bit-for-bit identical results.',
  },
  {
    title: 'Honest Separated Evaluation',
    detail:
      'EvalTerms separates material, piece_square, mobility, pawn_structure, king_safety, and file_control. Unit tests enforce terms.total() == white_cp so tutor and opponent explanations never invent uncomputed reasons.',
  },
  {
    title: 'Downward-Only Crate Graph',
    detail:
      'chess-core has zero workspace deps; chess-engine depends only on chess-core; chess-tutor depends only on chess-core and chess-engine and is strictly isolated from chess-opponent.',
  },
  {
    title: 'MIT Code & GPLv3 Isolation',
    detail:
      'All KingCraft crates are MIT-licensed with zero external network calls. Optional dev-time Stockfish cross-checks run only as a local child process inside chess-cli and are never bundled or shipped.',
  },
];

export const ArchitectureView: React.FC = () => {
  return (
    <div className="space-y-4">
      <section className="bg-[#111B2E] border border-[#2B3B59] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#2B3B59]">
          <h2 className="text-sm font-semibold text-[#F2F5FA]">
            Workspace Crate Dependency Matrix
          </h2>
          <p className="text-xs text-[#B4C0D4] mt-0.5">
            Dependencies point strictly downward, verified against Sovereign Chess Architecture and
            Integration Addendum v1.2.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#080D18] border-b border-[#2B3B59] text-[#B4C0D4]">
                <th className="py-2.5 pl-5 pr-3 font-semibold">Crate</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold">Internal Dependencies</th>
                <th className="py-2.5 pl-3 pr-5 font-semibold">Responsibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2B3B59]/60">
              {CRATE_LAYERS.map((crate) => (
                <tr key={crate.name} className="align-top">
                  <td className="py-3 pl-5 pr-3 font-mono font-semibold text-[#E5B84B] whitespace-nowrap">
                    {crate.name}
                  </td>
                  <td className="py-3 px-3 text-[#8BC38A] whitespace-nowrap">{crate.phase}</td>
                  <td className="py-3 px-3 font-mono text-[#9BB4D8]">{crate.dependsOn}</td>
                  <td className="py-3 pl-3 pr-5 text-[#B4C0D4] leading-relaxed">
                    {crate.responsibility}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {INVARIANTS.map((item) => (
          <div key={item.title} className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-5">
            <h3 className="text-sm font-semibold text-[#F2F5FA] mb-1.5">{item.title}</h3>
            <p className="text-xs text-[#B4C0D4] leading-relaxed">{item.detail}</p>
          </div>
        ))}
      </section>
    </div>
  );
};
