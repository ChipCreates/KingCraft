# KingCraft

Sovereign, offline-first chess: play, learn, and study classic games
with zero network calls, accounts, ads, subscriptions, or tracking.
Everything runs on your device — a clean-room Rust engine compiled to
WebAssembly, with a TypeScript fallback engine in a Web Worker.

## What's inside

- **Play** — seven opponent tiers (Novice to Master) with real clocks,
  Fischer increments, drag-and-drop, arrows, and wooden move audio.
  The bot confesses its plans: a dual-run honesty log records when a
  plan changed its move and what evaluation it gave up (capped at 75 cp).
- **Tutor** — 64 lessons (16 each: Basics, Openings, Middlegame, Endgames), rated puzzle trainer, mistake trainer with spaced repetition, opening explorer/repertoire, progress dashboard, analysis board with exact KQ/KR/KP tablebase, bot personalities, keyboard entry/premoves/high-contrast theme, PGN export with
  first-attempt confidence calibration and Look-Ahead Levels 1 and 2.
- **Historic games** — 50 classic games (1834–2017) to study or spar
  from any position.
- **Review** — post-game accuracy, classifications, and turning points.
- **Engine lab / CLI runner** — live evaluation breakdown, perft,
  self-play, gauntlets, and the lesson auditor, in the browser or
  from the terminal.

## Architecture

Rust workspace (7 crates): `chess-core` (FIDE rules, bitboards,
Zobrist) → `chess-engine` (alpha-beta, PVS, SEE, null-move, LMR,
tapered eval) → `chess-opponent` / `chess-tutor` → `chess-store` /
`chess-wasm` / `chess-cli`. Front end is React 19 + Vite + TypeScript.
Deterministic by design: decisions reproduce from `(FEN, seed, level)`.

## Build

```sh
npm install --legacy-peer-deps   # esbuild/vite peer conflict; see below
npm run build:wasm               # Rust -> src/wasm-pkg (needs wasm-pack)
npm run build                    # -> dist/
npm run preview
```

Known install wart: a clean `npm install` fails on an esbuild/vite
peer-dependency conflict; `--legacy-peer-deps` works.

## Verify

```sh
cargo test --workspace           # 27 tests
cargo run --release -p chess-cli -- perft --suite
cargo run --release -p chess-cli -- check-lessons
npm run lint                     # tsc --noEmit
```

`check-lessons` audits every lesson at depth 5. A **defect** (unlisted
move outclassing the marked-correct move while correct is not already
winning) fails the gate; **also-good alternatives** are reported as a
content backlog.

## Offline

Fonts are self-hosted, a service worker caches the app shell and
bundles after first load, and the app makes no third-party requests.
Installable as a PWA.

## License

MIT. Lessons are CC BY-SA 4.0. Fonts: Alata, Instrument Sans, and
Source Code Pro under the SIL Open Font License 1.1.

## Play online / releases

- **Web/PWA:** https://chipcreates.github.io/KingCraft/ (GitHub Pages,
  deployed from `main` by `.github/workflows/pages.yml`)
- **Desktop/Android releases:** push a `v*` tag; `.github/workflows/release.yml`
  builds Windows, Linux, macOS (universal), Android APK, and a Web/PWA zip
  via Tauri 2 (`src-tauri/`), attaching desktop installers to a draft
  GitHub Release. Android is debug-signed until a release keystore is
  configured in repo secrets; macOS/Windows builds are unsigned until
  signing certificates are added.
