<div align="center">

<img src="public/pwa-192x192.png" alt="KingCraft" width="96" height="96" />

# KingCraft

**Sovereign, offline-first chess — play, learn, and study classic games
with no accounts, ads, subscriptions, or tracking, and no third-party runtime services. It works offline after its assets are installed.**

[![Play online](https://img.shields.io/badge/play-online-E5B84B?style=flat-square)](https://chipcreates.github.io/KingCraft/)
[![Pages deploy](https://img.shields.io/github/actions/workflow/status/ChipCreates/KingCraft/pages.yml?branch=main&style=flat-square&label=pages)](https://github.com/ChipCreates/KingCraft/actions/workflows/pages.yml)
[![Release build](https://img.shields.io/github/actions/workflow/status/ChipCreates/KingCraft/release.yml?style=flat-square&label=release)](https://github.com/ChipCreates/KingCraft/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/ChipCreates/KingCraft?style=flat-square)](https://github.com/ChipCreates/KingCraft/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Rust](https://img.shields.io/badge/engine-Rust%20%2B%20WASM-dea584?style=flat-square)](crates/)
[![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?style=flat-square)](https://chipcreates.github.io/KingCraft/)

### ▶ [Play KingCraft in your browser](https://chipcreates.github.io/KingCraft/)

</div>

![KingCraft play screen](docs-assets/screenshots/play.png)

Most chess software wants something from you: an account, a
subscription, your attention for ads, your data for tracking. KingCraft
wants none of it. It is a complete chess game, tutor, and training hall
that runs entirely on your device — a clean-room Rust engine compiled
to WebAssembly, lessons and historic games bundled in, and your game
archive stored in a local SQLite database that never leaves the
machine. Install it as a PWA, download a desktop or Android build, or
just open the page: after first load it works fully offline, forever,
with no toll booths.

Two ideas make KingCraft different:

- **The opponent confesses.** Chess bots love explaining themselves
  with plausible text. KingCraft proves it mechanically: every planned
  move is dual-run against the engine's baseline, and an honesty log
  records when a plan actually changed the move and exactly how much
  evaluation was given up for it (capped at 75 centipawns). If the plan
  didn't matter, the log says so.
- **Confidence calibration.** In lessons you rate how sure you are
  *before* you move. Over time KingCraft shows whether your certainty
  matches your accuracy — the skill that decides when to calculate
  deeper and when to trust your gut.

## How to play

1. Open [the game](https://chipcreates.github.io/KingCraft/) (or a
   downloaded build) and pick a tier — Novice (~600) to Master
   (~2100) — plus a personality: balanced, attacker, positional,
   endgame grinder, or trickster.
2. Choose your color and clock (six time controls, Fischer increments,
   real flagging). Move by **dragging**, **clicking**, or **typing**
   SAN/UCI (`Nf3`, `g1f3`). Right-click-drag draws arrows;
   right-click marks squares. Premoves, keyboard entry, and a
   high-contrast colorblind-safe theme live in Settings.
3. Watch the plan panel: the bot tells you what it's trying to do, and
   the honesty log shows what that plan cost.
4. After the game, **Review** grades every move — accuracy,
   classifications, turning points — and your blunders can be sent to
   the **Train** tab, where they return as spaced-repetition cards
   until they stick.
5. New to chess? Start in **Learn**: 64 lessons from hanging pieces to
   the Lucena position, each ending in positions you play, not videos
   you watch.

### Playing with a friend (Remote Play)

Switch to **Remote** in the Play mode bar to play someone in another
location — no accounts, no owner-run server, and KingCraft stays a
static site. Hints, evaluation, and engine analysis are automatically
turned off during remote games, and draws or takebacks require both
players to agree.

#### Option 1: Play by link (works on any connection)

1. Tap **Remote**, choose White or Black, and tap **New Play-by-Link
   Game**.
2. Make your move. KingCraft saves the game on your device and opens
   the share sheet (with **Copy** as a fallback). Send that link by
   text or any messenger.
3. Your friend opens the link, plays their reply, and sends the new
   link back. Every move is replayed through the rules engine — illegal
   moves, old links, and conflicting histories are caught automatically.
4. Games have no clock in this mode and survive reloading or closing
   the browser.

#### Option 2: Live play (direct browser-to-browser WebRTC)

1. The host picks a color (and optional clock, where the **host's clock
   is the reference**) and taps **Host Live Game**.
2. Once ICE gathering finishes, send the invite link (`#kcrtc=offer.…`)
   to your friend.
3. Your friend opens the invite, reviews the STUN/TURN server notice,
   taps **Join Live Game**, and sends back the reply link
   (`#kcrtc=answer.…`).
4. When the host opens the reply link in the same browser, it is passed
   to the waiting tab automatically via `BroadcastChannel`. If it opens
   in a different browser or installed app, paste it into the **Paste
   reply** box and tap **Connect**.
5. If a connection drops, tap **Reconnect live** to exchange new links
   from your saved history, or **Continue by link** to finish the same
   game over messenger.

#### Privacy & network settings

- All move and signaling data stays after the `#` in the link, so it is
  never sent to the web host.
- **Play by link** makes zero network requests.
- **Live play** uses a public STUN server by default
  (`stun:stun.l.google.com:19302`) solely to discover connection
  addresses — it learns each player's IP address, never the moves. You
  can replace or clear STUN, or enter your own optional TURN relay, in
  **Settings → Remote Play & Network**. Some strict firewalls require a
  TURN relay for direct connections.

## What's inside

| | |
|---|---|
| **Play** | 7 tiers × 5 personalities, real clocks, opening book, variation branching, FEN/PGN import, PGN export, wooden move audio |
| **Learn** | 64 lessons (Basics / Openings / Middlegame / Endgames), confidence calibration, Look-Ahead Levels 1–2, traps from both sides |
| **Train** | 252 rated puzzles mined from master games, mistake trainer with 1/3/7/21-day SRS, opening explorer + repertoire, progress dashboard |
| **Historic** | 80 masterpieces (1750–2023, from Légal's Mate to the modern era): replay, guess-the-move at the critical moment, or spar from any position |
| **Analysis** | Multi-PV lines, eval graph, exact KQ/KR/KP/KBN/KBB tablebase, FEN loading |
| **Engine Lab** | Live eval breakdown, perft, self-play gauntlets, lesson auditor — in the browser or via `chess-cli` |

![Historic games with fixed archive sidebar](docs-assets/screenshots/historic.png)

![Learn — 64-lesson curriculum](docs-assets/screenshots/learn.png)

![Train — puzzles, mistakes, openings, progress](docs-assets/screenshots/train.png)

## Sovereign by design

- **No network at runtime.** Fonts, engine WASM, SQLite WASM, lessons,
  puzzles, and the opening book are all bundled or self-hosted. The
  service worker precaches everything; after first load, airplane mode
  is fine.
- **Your data stays yours.** Games and analysis live in a Rust-driven
  SQLite database (schema and statements owned by `chess-store`,
  executed by sql.js in the browser, persisted locally) with an
  IndexedDB fallback. Export PGN any time.
- **Deterministic.** Every bot decision reproduces from
  `(FEN, seed, level)` — node budgets and a SplitMix64 seed, never
  wall-clock luck. Self-play gauntlets verify the tiers order
  correctly (Master scores 75% vs Advanced, implied +191 Elo).

## Architecture

Rust workspace (7 crates): `chess-core` (FIDE rules, bitboards,
incremental Zobrist) → `chess-engine` (alpha-beta, PVS, SEE with
X-ray, null-move pruning, LMR, tapered eval) → `chess-opponent` /
`chess-tutor` → `chess-store` / `chess-wasm` / `chess-cli`. Front end is React 19 + Vite + TypeScript. **Rust is the single
authoritative production AI/search engine**: compiled to WASM it
executes every search and evaluation operation in the Web Worker (bot
moves, confessed plans, personalities, hints, multi-PV search,
look-ahead, player-move evaluation, tablebase probes, and the search
behind game review), and the same Rust crates power the CLI. Each worker
response reports the runtime that actually executed that operation; if
WASM is unavailable, operations fail explicitly and the UI shows an
engine-unavailable banner with retry (no TypeScript search fallback).
`src/engine/core.ts` is an intentionally maintained **UI-side rules
mirror** used for synchronous board legality, draw claims, timeout
adjudication, and replay without round-tripping the worker, continuously
cross-checked against Rust `chess-core` by the Quality Gate's
differential parity harness (`npm run check-parity`). Desktop and
Android builds wrap the same app in Tauri 2 (`src-tauri/`).

## Downloads & releases

- **Web/PWA:** https://chipcreates.github.io/KingCraft/ (deployed from
  `main` on every push)
- **Windows / Linux / macOS / Android:** see
  [Releases](https://github.com/ChipCreates/KingCraft/releases).
  Pushing a `v*` tag builds all platforms plus a Web/PWA zip via
  `.github/workflows/release.yml`. Android is debug-signed and desktop
  builds are unsigned until signing secrets are configured.

## Build from source

```sh
npm ci
npm run build:wasm               # Rust -> src/wasm-pkg (needs wasm-pack)
npm run build                    # -> dist/
npm run preview
```

## Verify

```sh
cargo test --workspace           # engine, tutor, store tests
cargo run --release -p chess-cli -- perft --suite
cargo run --release -p chess-cli -- check-lessons
cargo run --release -p chess-cli -- gauntlet --pair master:advanced --games 16
npm run lint                     # tsc --noEmit
npm run check-rules              # TS rules checks
npm run check-parity             # Rust vs TS differential rules parity
npm run check-storage            # SQLite failure recovery & atomic backup import
npm run check-historic           # Replay & verify all 80 historic games
npm run check-remote             # Play-by-link, WebRTC signaling & security checks
npm run check-browser            # Headless Chrome smoke checks (incl. remote links)
```

The lesson auditor searches every lesson position at depth 5 and fails
the build if an unlisted move outclasses the taught move by more than
the margin in a non-winning position — the curriculum is
engine-checked, not just written.

## Licenses

- Code: MIT
- Lessons: CC BY-SA 4.0
- Fonts (Alata, Instrument Sans, Source Code Pro): SIL OFL 1.1
- Historic game scores: public domain

---

*For David Jacobs, who loved this game.*

*Every board set up is an invitation: to think deeply, to be bold, to
begin again.*

*Some chairs stay empty, but the game goes on, and so does what you
brought to it. This one was built with your seat in mind.*

*Your move, David.*

*KingCraft is part of [Grey Harbor](https://greyharbor.net/games/KingCraft/) — free
browser games with no ads, accounts, subscriptions, or tracking.
Come in from the cold. The toll booths are closed.*
