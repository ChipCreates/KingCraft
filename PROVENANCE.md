# Provenance & Licensing (`PROVENANCE.md`)

Tracks every rule reference, asset, engine, and dataset used in **KingCraft**. Updated from Phase 1 onward.

## License Matrix
| Component | License | Notes |
| --- | --- | --- |
| Source code (`chess-*`, web app, Tauri shell) | MIT | Clean-room Rust/Web implementation |
| Original lessons & artwork | CC BY-SA 4.0 | Written fresh in plain language |
| Lichess broadcast game data | CC BY-SA 4.0 | Separate pack with attribution |
| Lichess database exports (practice positions) | CC0 | Public domain |
| Capablanca, *Chess Fundamentals* | CC0 / Public Domain | GitHub edition |
| Edward Lasker, *Chess Strategy* | Public Domain (US) | Verify non-US terms before commercial use |
| Stockfish (dev-time verification only) | GPLv3 | **Never bundled or shipped**; optional local CLI check only |

## Excluded / Reference-Only Sources
- **Farnsworth, *Predator at the Chessboard*:** CC BY-NC-ND (link/recommend only, do not adapt).
- **Lumbra's Gigabase:** CC BY-NC 4.0 (excluded from commercial releases).
- **Wikibooks Chess (PDF):** GFDL (do not copy text directly).

## Asset Log
| Date | Path / Component | Source | License |
| --- | --- | --- | --- |
| 2026-12-27 | `rules.md` | FIDE Laws of Chess (spec summary) | MIT |
| 2026-12-27 | `Cargo.toml` | Original workspace scaffold | MIT |
| 2026-12-27 | `crates/chess-core` | Clean-room Rust FIDE rules core | MIT |
| 2026-12-27 | `crates/chess-engine` | Clean-room alpha-beta search, TT, quiescence & separated eval | MIT |
| 2026-12-27 | `crates/chess-cli` | Clean-room perft, FEN/PGN validator, self-play & dev-only external `--stockfish` check | MIT |
| 2026-12-27 | `crates/chess-opponent` | Phase 3 calibrated beginner-to-casual levels (`levels.rs`) | MIT |
| 2026-12-27 | `crates/chess-wasm` | Single front-end JSON/WASM interface bridge | MIT |
| 2026-12-27 | `src/components/PlayBoardView.tsx` | Phase 3 offline-first playable web board & Web Worker engine runner | MIT |
| 2026-12-27 | `crates/chess-tutor` | Phase 4 Lesson Schema v1, Look-Ahead Levels 1 & 2, and lesson auditor | MIT |
| 2026-12-27 | `crates/chess-store` | Phase 4–5 spaced review (1/3/7/21d), companion plan archive & firstAttempt-only confidence store | MIT |
| 2026-12-27 | `lessons/curriculum-v1.json` | 4 original plain-language lessons (1 per curriculum stage) | CC BY-SA 4.0 |
| 2026-12-27 | `crates/chess-opponent/src/plans.rs` | Phase 5 opponent plans (`open-file`, `attack-king`, `push-passed-pawn`), 8-ply cooldown & dual-run honesty log | MIT |
| 2026-12-27 | `src/components/PlanReviewPanel.tsx` | Phase 5 post-game plan guessing, honest confession inspector & live-game confidence calibration | MIT |
| 2026-12-27 | `src/engine/historicGames.ts` | Curated 8-game historical chess scores (1851–1956, public domain game facts) with original plain-language key-moment notes | MIT (code) / CC BY-SA 4.0 (original notes) |
| 2026-12-27 | `src/components/SettingsDrawer.tsx`, `src/components/MoveHistorySidebar.tsx`, `src/components/HistoricGamesView.tsx` | Offline settings panel, responsive desktop/mobile move history viewer & playable historical games UI | MIT |
