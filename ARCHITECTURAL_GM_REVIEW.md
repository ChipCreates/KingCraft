# KingCraft — Deep Architectural Analysis & Grandmaster Playability Review

**Date:** December 27, 2026  
**Scope:** Full-stack codebase audit (7-crate Rust workspace + React/TypeScript web application + Web Worker engine runtime) and Grandmaster over-the-board playability, coaching, and competitive assessment.

---

## Executive Summary

| Lens | Rating | Summary |
| :--- | :--- | :--- |
| **Architectural Design Philosophy** | **8.5 / 10** | Exceptional domain separation, stateless hardware-independent determinism, explainable dual-run plan honesty harness, and genuine offline sovereignty. |
| **Current Runtime Execution** | **6.5 / 10** | Held back by running a slow TypeScript mailbox mirror instead of compiled `chess-wasm`, repetition blindness across the Web Worker boundary, redundant double searches, a cosmetic clock, and synchronous main-thread confidence checks. |
| **Grandmaster Playability & Market Readiness** | **6.5 / 10** (Beginner/Tutor: **8 / 10**, Club 1500+: **4.5 / 10**) | Two genuinely novel coaching features (*Confessed Opponent Plans* and *First-Attempt Confidence Calibration*) plus dignified Royal Navy visual craft, limited today by a ~1350–1500 practical Elo ceiling, click-only board ergonomics, and thin lesson/historic content volume. |

---

# Part 1: Senior Software Architect Analysis

## 1.1 Architectural Strengths

1. **Strict Unidirectional Dependency DAG:**  
   The 7-crate Rust workspace (`crates/chess-core` → `chess-engine` → `chess-opponent` / `chess-tutor` → `chess-store` / `chess-wasm` / `chess-cli`) maintains clean domain boundaries. Crucially, `chess-tutor` Look-Ahead Level 1 depends *only* on `chess-core`, and Level 2 depends *only* on `chess-engine` (never `chess-opponent`), guaranteeing that bot-weakening heuristics never contaminate tactical truth.
2. **Stateless, Hardware-Independent Determinism:**  
   `search(pos, limits, seed)` accepts explicit node budgets (`maxNodes`) rather than wall-clock deadlines and uses deterministic `SplitMix64` tie-breaking. Strength is repeatable across devices, and every move decision can be reproduced bit-for-bit from `(FEN, seed, level)`.
3. **Dual-Run Plan Honesty Harness (`src/engine/plans.ts`):**  
   Rather than fabricating post-game narratives, KingCraft runs baseline move selection and plan-biased move selection with the same seed, caps strategic sacrifice strictly at `MAX_PLAN_EVAL_SACRIFICE_CP = 75`, and logs `planChangedChoice` and `evalGivenUp`. Post-game explanations are mechanically truthful.
4. **Sovereign Offline-First Architecture:**  
   Zero external runtime network calls, zero telemetry, zero external audio/image hotlinks (synthesized Web Audio in `src/engine/sound.ts`), schema-versioned `localStorage` with 2 MB-capped JSON backup/import (`src/engine/tutorStore.ts`), and complete cross-platform PWA icon/manifest assets.

---

## 1.2 Critical Architectural Findings & Codebase Bugs

### `[ARCH-01]` Dual-Implementation Split & Parity Drift (Rust Bitboards vs. TS Mailbox)
* **Evidence:** The browser executes a hand-mirrored TypeScript engine (`src/engine/core.ts`, `eval.ts`, `search.ts`, `opponent.ts`, `plans.ts`) inside `src/engine/engine.worker.ts` rather than compiled WebAssembly from `crates/chess-wasm`.
* **Performance Cost (10–30× NPS loss):**
  * `crates/chess-core/src/lib.rs` uses `u64` bitboards; `src/engine/core.ts` uses a 64-element `(Piece | null)[]` mailbox with `BigInt` Zobrist keys. Every `makeMove` allocates a cloned 64-element array (`pos.board.slice()`), new `Piece` objects, and spreads `pos.history`.
  * `legalCaptures(pos)` (`src/engine/core.ts:588`) calls `legalMoves(pos).filter(...)`, generating **all legal moves** inside quiescence search just to discard quiet moves.
  * `quiescence()` (`src/engine/search.ts:176`) calls full `evaluate(p)` on every leaf/qnode—allocating `Set`, `Uint8Array`, arrays, and algebraic square strings (`toAlgebraic`) thousands of times per move—whereas Rust `crates/chess-engine/src/search.rs` uses `evaluate_fast`.
* **Observed Parity Drift:**
  * `computeHint` budgets `maxNodes: 12_000` in TypeScript (`src/engine/opponent.ts:221`) vs. `max_nodes: 15_000` in Rust (`crates/chess-wasm/src/lib.rs:123`).
  * `src/engine/search.ts` clamps `maxDepth` to `12` and check extensions to `d < 12`, whereas `crates/chess-engine/src/search.rs` clamps `max_depth` to `32` and check extensions to `depth < 16`.
  * **Rust micro-bug:** `crates/chess-engine/src/search.rs:415` re-invokes `evaluate_fast(pos)` inside the quiescence capture loop for delta pruning instead of hoisting `stand_pat` computed on line 383.

### `[ARCH-02]` Threefold Repetition Blindness Across the Web Worker Boundary
* **Evidence:** `src/engine/engine.worker.ts:14–38` accepts only `fen: string` in worker requests and reconstructs the board via `parseFen(req.fen)`, which initializes `position.history = [hash]` with a single entry.
* **Impact:** The engine inside the Web Worker has **zero memory of earlier game positions**. During search, `isThreefoldRepetition(p)` can never trigger on positions repeated from the live game history. A winning bot can wander into an accidental threefold draw, and a losing bot cannot recognize a saving perpetual check as `0.00`.

### `[ARCH-03]` Redundant 2× Full Search Cost in `choosePlannedMove`
* **Evidence:** `src/engine/plans.ts:416–429` calls `chooseLevelMove(pos, level, seed)` (which runs a full iterative-deepening `search()`) and then immediately invokes the exact same `search()` a second time with identical limits and seed.
* **Impact:** Doubles bot thinking CPU cost and battery drain on mobile devices with zero functional benefit.

### `[ARCH-04]` Synchronous Main-Thread Search Blocking on Confidence-Tagged Moves
* **Evidence:** `src/components/PlayBoardView.tsx:533–538` runs `search(livePosition, { maxDepth: 2, maxNodes: 4_500 })` synchronously inside `commitPlayerMove` on the React UI thread when `moveConfidenceTag` is active.
* **Impact:** Causes visible UI jank/frame drops on mobile and low-power devices right when the player commits a move.

### `[ARCH-05]` Cosmetic Clocks Without Flagging or Time Controls
* **Evidence:** `src/components/PlayBoardView.tsx:198–199, 238–249` hardcodes `900` seconds (15:00) and decrements `Math.max(0, s - 1)` every second without ever triggering a timeout/flag termination, supporting increments, or letting players pick Bullet/Blitz/Rapid/Unlimited controls.

### `[ARCH-06]` Monolithic UI Component & Duplicated Worker Plumbing
* **Evidence:** `src/components/PlayBoardView.tsx` is a 1,505-line monolith handling board state, game history, worker RPC, clocks, PGN export, confidence tagging, and responsive layout. Both `PlayBoardView.tsx` and `HistoricGamesView.tsx` spawn separate `new Worker(...)` instances and duplicate stale-token cancellation boilerplate.

### `[ARCH-07]` Root Full-Window Search Overhead & Missing Modern Pruning Primitives
* **Evidence:** `src/engine/search.ts:346` and `crates/chess-engine/src/search.rs:173` search every root legal move with a full `(-INF, INF)` window so all root candidates receive exact centipawn scores.
* **Impact:** Forfeits 3–5× alpha-beta pruning at the root on 30–40 legal move positions. Combined with the absence of Principal Variation Search (PVS), Null-Move Pruning (NMP), Late Move Reductions (LMR), Static Exchange Evaluation (SEE) in Q-search, and TT probing in Q-search, effective depth is severely constrained per unit of node budget.

### `[ARCH-08]` Local Storage Archive Ceiling
* **Evidence:** `src/engine/storage.ts:47` stores full PGN + companion plan logs in `window.localStorage` capped at 50 games. While clean for v1, `localStorage` (~5 MB browser quota, synchronous JSON serialization) will not scale to large personal archives or cached per-ply post-game engine evaluations.

---

# Part 2: Grandmaster Review — Playability & Chess Quality

## 2.1 Playing Strength & Elo Reality Check

### `[GM-01]` Practical Elo Ceiling (~1350–1500 vs. Labeled 1600) & Missing Upper Ladder
* The five levels span `Novice (~600)` through `Steady (~1600)` (`src/engine/opponent.ts:25–91`).
* Because `Steady` caps at `maxDepth: 4`, `maxNodes: 35_000`, and searches all ~35 root moves with an open window, in complex middlegames it regularly exhausts its 35k node budget at **depth 2 or 3** (+ Q-search).
* Practical tournament strength tops out near **1350–1500** rather than a solid 1600 FIDE/USCF club player, frequently missing 3-move quiet combinations and *zwischenzugs*. Players rated 1600–2200 have no challenging sparring partner.
* **Strength at Beginner Tiers (600–1300):** Calibrating lower tiers via `tacticalOversightPct`, `maxEvalDropCp`, temperature-weighted candidate sampling, and `alwaysPlayMateInOne` creates far more natural beginner play than crude engines that play GM moves followed by random queen blunders.

### `[GM-02]` Missing Opening Book
* With zero opening book, move 1 onward is driven purely by static PSTs + mobility (`src/engine/eval.ts`). This produces predictable, repetitive opening lines and occasional anti-theoretical habits (e.g., blocking the c-pawn with `Nc3` in `d4` openings or neglecting classic Sicilian, Ruy Lopez, and Queen's Gambit structures).

### `[GM-03]` Endgame & Positional Evaluation Blindspots (`src/engine/eval.ts`)
* **No Mop-Up Evaluation:** In bare endgames (`K+R vs K`, `K+Q vs K`), `KING_EG` lacks a **king-to-king proximity term** (`14 - ManhattanDist(wK, bK)`). At depth 3–4, the engine can shuffle pieces instead of marching its king in to force mate.
* **Missing Endgame Draw & Conversion Terms:** No opposite-colored bishops draw scaling, no king proximity to passed pawns (critical for pawn endgames / Rule of the Square), and no distinction between free and blockaded passed pawns.
* **Missing Middlegame Nuance:** `singleKingSafety` does not penalize an uncastled king trapped in the center with lost castling rights, weakened fianchetto color complexes, or opposite-side castling pawn storms. Missing backward pawns, knight outposts, and bad-bishop penalties.

---

## 2.2 Board Ergonomics & Table Feel

### `[GM-04]` Click-Only Input, Instantaneous Moves & No Analysis Drawing
* **Click-only (`src/components/ChessBoard.tsx`):** No pointer/touch **drag-and-drop**. Drag-and-drop is baseline muscle memory for virtually all modern desktop and mobile chess players.
* **No piece movement animations:** Pieces teleport instantaneously on bot moves, forcing extra visual scanning compared to a smooth ~120ms slide transition.
* **No user-drawn arrows or square highlights:** Players cannot right-click to draw calculation arrows or mark key squares during play or study.
* **Audio texture (`src/engine/sound.ts`):** Pure sine/triangle oscillator beeps are clean and offline-safe, but lack the tactile percussive wood-on-wood feel of real chess pieces.
* **No variation branching or FEN/PGN import:** Players can step linearly through a game (`←`/`→`) in `MoveHistorySidebar.tsx`, but cannot branch into exploratory "what-if" lines on the board or paste external FEN/PGN positions for study outside Engine Lab.

---

## 2.3 Pedagogy, Historic Games & Content Depth

### What Makes KingCraft Uniquely Strong (GM Endorsement)
1. **Confessed Opponent Plans + Plan Recognition (`plans.ts` + `PlanReviewPanel.tsx`):** Trains prophylactic, strategic reading ("What is my opponent trying to achieve?") rather than purely reactive blunder alerts.
2. **First-Attempt Confidence Calibration + Look-Ahead Levels 1 & 2 (`tutor.ts`, `tutorStore.ts`):** Rigorously measures overconfidence vs. underconfidence on first attempts only, while drilling anti-blunder scanning (Level 1) and forcing-reply prediction within 30 cp (Level 2).
3. **Historic "Spar From Position" (`HistoricGamesView.tsx`):** Taking over either side of a classic master position against a calibrated engine is proven tournament training.

### `[GM-05]` Curriculum Volume Gap
* `lessons/curriculum-v1.json` currently contains only **4 lessons** (1 per stage: Basics, Openings, Middlegame, Endgames). The branching runner, spaced review scheduler (1/3/7/21 days), and automated `auditLesson` unlisted-move checker are production-ready, but a learner exhausts the entire curriculum in ~5 minutes.

### `[GM-06]` Historic Games Balance & Strict Guess-the-Move Grading
* `src/engine/historicGames.ts` contains **8 games (1851–1956)**—all sharp tactical/sacrificial games, 7 of 8 White wins, zero post-1956 champions (Tal, Karpov, Kasparov, Carlsen), and zero positional or endgame classics (Capablanca, Rubinstein, Smyslov).
* `HistoricGamesView.tsx:370` grades *Guess Move* with exact equality (`movesEqual(mv, expected.move)`). In 19th-century romantic games where multiple winning moves (or cleaner refutations) exist, marking an equally strong move simply "wrong" without engine context feels unfair.

### `[GM-07]` Missing Post-Game Accuracy & Blunder Review
* Post-game review currently shows the bot's confessed plan timeline (`PlanReviewPanel.tsx`)—a great strategic layer—but provides no **evaluation graph**, **average centipawn loss (ACPL) / accuracy summary**, or **top 3 tactical turning points/blunders** from the player's own moves.

---

# Part 3: Competitive Benchmark Matrix

| Dimension | **KingCraft (Current)** | **Lichess** | **Chess.com** | **Dr. Wolf / Magnus Trainer** | **Lucas Chess (Offline)** |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Core Positioning** | Offline-first chess + strategic/metacognitive coach | Free online chess & study gold standard | Commercial social/coaching platform | Interactive beginner coaching | Offline training workbench |
| **Playing Strength** | ~600–1450 practical (4-ply clean-room AB) | Up to 3600+ (Stockfish 17 WASM) | Up to 3200+ (Komodo/Stockfish) | Adaptive (~600–2000) | 60+ engines (600–3600+) |
| **Strategic Plan Transparency** | **Category-leading** (dual-run honesty log) | None (raw eval/PV) | Generic post-hoc Coach blurbs | Scripted positional tips | Basic tutor hints |
| **Metacognition & Look-Ahead** | **Unique** (L1/L2 + first-attempt calibration) | Puzzles / Storm (no calibration) | Puzzles & Insights (paywalled) | Guided Q&A | Tactically deep, no calibration |
| **Board Feel (Drag/Anim/Arrows)** | Click-only, instant moves, read-only arrows | **Gold standard** (drag, premove, arrows, anim) | Excellent (drag, premove, arrows, anim) | Polished mobile touch | Functional, dated desktop UI |
| **Post-Game Analysis** | Plan confession + linear replay | Stockfish ACPL, blunders, variation tree | CAPS accuracy, Brilliant/Miss tags | Mid-game explanations | Deep multi-engine analysis |
| **Content Volume** | **Thin** (4 lessons, 8 historic games) | Millions of puzzles/studies | Thousands of lessons, 100+ bots | Structured courses | Huge offline packs |
| **Privacy / Offline / Cost** | **100% offline, MIT, zero ads/accounts** | Free/open, mostly online | Paywalled, ads, telemetry | Subscription paywall | Free offline desktop only |

---

## Summary of Findings Index

| ID | Category | Severity | Core Issue |
| :--- | :--- | :--- | :--- |
| `ARCH-01` | Architecture / Perf | **Critical** | Browser runs slow TS mailbox mirror instead of compiled `chess-wasm`; parity drift already present. |
| `ARCH-02` | Correctness | **Critical** | Web Worker receives FEN only; engine is blind to live-game threefold repetition history. |
| `ARCH-03` | Performance | **High** | `choosePlannedMove` executes two identical full `search()` calls per bot move. |
| `ARCH-04` | Responsiveness | **High** | Live-game confidence tagging runs synchronous `search()` on the UI main thread. |
| `ARCH-05` | Gameplay / UX | **High** | 15:00 clock is hardcoded and cosmetic—never flags on timeout, no time controls/increments. |
| `ARCH-06` | Maintainability | **Medium** | `PlayBoardView.tsx` (1,505 LOC) monolith + duplicated Worker lifecycle across views. |
| `ARCH-07` | Engine Search | **High** | Open-window root search + missing PVS, SEE, NMP, LMR, and Q-search TT probing. |
| `ARCH-08` | Persistence | **Medium** | 50-game `localStorage` archive cap; unsuitable for large archives + eval caches. |
| `GM-01` | Playing Strength | **High** | Practical ceiling ~1350–1500; missing Advanced (~1850) and Master (~2100+) levels. |
| `GM-02` | Opening Quality | **Medium** | No opening book; repetitive and occasionally anti-theoretical opening play. |
| `GM-03` | Evaluation | **High** | Missing mop-up endgame king proximity, passed-pawn king distance, OCB scaling, center-king & outpost terms. |
| `GM-04` | Board Ergonomics | **High** | Click-only input, no glide animations, no user-drawn arrows, synthetic beeps, no variation branching. |
| `GM-05` | Pedagogy Volume | **High** | Only 4 lessons in `curriculum-v1.json`. |
| `GM-06` | Historic Games | **Medium** | Only 8 tactical pre-1957 games (7 White wins) and overly rigid exact-move Guess grading. |
| `GM-07` | Post-Game Coaching | **High** | No post-game eval graph, ACPL/accuracy metric, or tactical blunder/key-moment summary. |
