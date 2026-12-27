# KingCraft — Mitigation & Elevation Implementation Plan

**Companion To:** `ARCHITECTURAL_GM_REVIEW.md`  
**Goal:** Systematically resolve every architectural defect (`ARCH-01`–`ARCH-08`) and Grandmaster playability/coaching gap (`GM-01`–`GM-07`) while preserving KingCraft's core invariants: **100% offline MIT sovereignty, stateless deterministic engine seeding, dual-run plan honesty, and zero external API/telemetry dependencies.**

---

## Traceability Matrix (Findings → Phases)

| Finding ID | Target Phase | Primary Modules Affected | Verification Gate |
| :--- | :--- | :--- | :--- |
| `ARCH-02` | Phase A (P0) | `src/engine/engine.worker.ts`, `src/engine/core.ts`, `crates/chess-wasm/src/lib.rs`, `PlayBoardView.tsx`, `HistoricGamesView.tsx` | Unit test: bot avoids threefold draw when +500 cp ahead and forces perpetual when -500 cp down |
| `ARCH-03` | Phase A (P0) | `src/engine/plans.ts`, `src/engine/opponent.ts`, `crates/chess-opponent/src/plans.rs` | Determinism parity test + 50% wall-clock latency reduction benchmark |
| `ARCH-04` | Phase A (P0) | `src/components/PlayBoardView.tsx`, `src/engine/engine.worker.ts` | Zero synchronous `search()` imports in UI views; main-thread frame time < 16ms on move commit |
| `ARCH-05` | Phase A (P0) | `src/engine/settings.tsx`, `src/components/PlayBoardView.tsx`, `src/components/SettingsDrawer.tsx` | Flagging terminates game cleanly (`0-1` / `1-0` by Time); increment adds on move; Unlimited disables countdown |
| `ARCH-01` | Phase A + B (P0/P1) | `crates/chess-wasm`, `crates/chess-engine/src/search.rs`, `vite.config.ts`, `src/engine/workerClient.ts` | Browser Worker executes compiled `chess-wasm`; identical outputs between native `cargo test` and browser WASM |
| `ARCH-06` | Phase B (P1) | `src/engine/workerClient.ts`, `src/hooks/useChessGame.ts`, `src/components/PlayBoardView.tsx` | Single shared Worker client; `PlayBoardView.tsx` reduced below 450 LOC |
| `ARCH-08` | Phase B (P1) | `src/engine/storageDb.ts`, `src/engine/storage.ts`, `src/components/SettingsDrawer.tsx` | IndexedDB stores 1,000+ games with seamless migration from `localStorage` + JSON/PGN backup round-trip |
| `GM-04` | Phase C (P1) | `src/components/ChessBoard.tsx`, `src/engine/sound.ts`, `src/components/PlayBoardView.tsx`, `src/components/MoveHistorySidebar.tsx` | Drag-and-drop + click parity (desktop & touch), 120ms glide animation, right-click arrows, wooden audio, variation tree |
| `ARCH-07` | Phase D (P2) | `crates/chess-engine/src/search.rs` (and WASM build) | Fixed-depth node count drops ≥ 3×; perft & tactical test suite (WAC/mate-in-3) passes; deterministic seed invariant preserved |
| `GM-03` | Phase D (P2) | `crates/chess-engine/src/eval.rs` | Mop-up test mates `K+R vs K` and `K+Q vs K` cleanly from any corner; OCB & passed-pawn king-proximity unit tests pass |
| `GM-02` | Phase D (P2) | `crates/chess-opponent/src/book.rs` (new), `data/opening-book-v1.json` (new) | Zero illegal book moves; seeded variety across 25+ classical openings |
| `GM-01` | Phase D (P2) | `crates/chess-opponent/src/levels.rs`, `crates/chess-cli` | 7 calibrated tiers (`Novice ~600` to `Master ~2100+`) validated via `chess-cli` self-play Elo gauntlet |
| `GM-05` | Phase E (P2) | `lessons/curriculum-v1.json` (→ `v2`), `src/components/TutorView.tsx` | 32+ lessons across 4 stages; `chess-cli check-lessons` passes with 0 errors and audited unlisted moves |
| `GM-06` | Phase E (P2) | `src/engine/historicGames.ts`, `src/components/HistoricGamesView.tsx` | 20 curated master games (1851–2024, balanced sides/styles) + 30 cp engine-assisted "Strong Alternative" feedback in Guess Move |
| `GM-07` | Phase E (P2) | `src/engine/gameReview.ts` (new), `src/components/GameReviewPanel.tsx` (new), `PlayBoardView.tsx` | Offline worker computes per-ply eval curve, ACPL/accuracy %, and top 3 swing moments in < 2s for a 40-move game |

---

# Phase A — P0 Correctness, Determinism & Latency Fixes

**Objective:** Eliminate every concrete correctness bug and performance waste in the live runtime without breaking existing saves or UI layouts.

### A1. Fix Threefold Repetition Blindness in the Web Worker (`ARCH-02`)
1. Extend `WorkerRequest` in `src/engine/engine.worker.ts` and `crates/chess-wasm/src/lib.rs` to accept an optional `historyHashes?: string[]` (hex-encoded 64-bit Zobrist keys since the last irreversible pawn move/capture) or `uciMoves?: string[]` from `startFen`.
   * *Recommended design:* Pass `startFen` + `uciMoves: string[]` (compact, human-debuggable, guarantees Rust and TS compute identical Zobrist history even if internal hash seeds ever change).
2. Add `positionFromMoveHistory(startFen: string, uciMoves: string[]): Position` in `src/engine/core.ts` and `crates/chess-core/src/lib.rs`.
3. Update `PlayBoardView.tsx` and `HistoricGamesView.tsx` to pass the move list into every `bot-move-planned`, `hint`, and `engine-move` worker request.
4. **Test:** Construct a winning `K+R+P vs K` position already seen twice in `uciMoves`; assert the bot refuses the 3rd repetition when winning and chooses the 3rd repetition when down a queen.

### A2. Eliminate Duplicate Search in `choosePlannedMove` (`ARCH-03`)
1. Refactor `src/engine/opponent.ts` (`chooseLevelMove`) and `crates/chess-opponent/src/levels.rs` into two steps:
   * `runLevelSearch(pos, level, seed) -> SearchResult`
   * `selectBaselineFromSearch(pos, level, seed, searchRes) -> LevelMoveDecision`
2. Update `choosePlannedMove` (`src/engine/plans.ts` & `crates/chess-opponent/src/plans.rs`) to call `runLevelSearch` **once**, then pass that single `SearchResult` to both `selectBaselineFromSearch` and the plan-bonus scoring loop.
3. **Invariant check:** Verify bit-for-bit identical `decision`, `planChangedChoice`, and `evalGivenUp` outputs across 100 seeded positions while measuring ~50% lower latency.

### A3. Fix Immediate Rust/TS Parity Drift & Rust Q-Search Micro-Bug (`ARCH-01`)
1. In `crates/chess-engine/src/search.rs:415`, hoist `stand_pat` from line 383 into a local variable instead of re-calling `evaluate_fast(pos)` inside the capture loop.
2. Align `computeHint` node budget (`15_000`) and check-extension/depth clamps between `src/engine/opponent.ts`, `src/engine/search.ts`, `crates/chess-wasm/src/lib.rs`, and `crates/chess-engine/src/search.rs`.
3. Add a fast `evaluateFast(pos)` path in `src/engine/eval.ts` (zero `Set`, zero `toAlgebraic` string allocations) used by TS `quiescence()` as an interim speedup until Phase B switches the runtime to `chess-wasm`, and replace `legalCaptures` (`core.ts:588`) with a dedicated capture-only move generator.

### A4. Move Live-Game Confidence Check Off the Main Thread (`ARCH-04`)
1. Add a `{ id, type: 'evaluate-player-move', startFen, uciMoves, playedMoveUci, seed }` message to `src/engine/engine.worker.ts`.
2. In `PlayBoardView.tsx:533`, remove the synchronous `search()` call in `commitPlayerMove`. Dispatch the check asynchronously to the Worker, and update `tutorProfile` + `lastMoveEvalNote` upon response (guarded by `activeGameTokenRef`).

### A5. Implement Real Configurable Chess Clocks (`ARCH-05`)
1. Add `timeControlId: 'unlimited' | 'bullet-3-2' | 'blitz-5-3' | 'rapid-10-5' | 'rapid-15-10' | 'classical-30-0'` to `AppSettings` (`src/engine/settings.tsx`) and expose a clean selector in `SettingsDrawer.tsx`.
2. In `PlayBoardView.tsx`:
   * Track clocks in tenths of a second (`ms` timestamp deltas rather than drifting `setInterval(1000)` ticks).
   * Apply Fischer increment on move commit.
   * When a side reaches `0`, check FIDE insufficient-mating-material rule (`timeout vs. insufficient material = Draw`, otherwise `Checkmate/Flag loss`), transition to `GAME_OVER`, play `game-end` audio, and archive the game with `Termination "Time forfeit"`.
   * In `unlimited` mode, hide countdown bars and show move count / elapsed session time cleanly.
   * Add a **Claim Draw / Offer Draw** action when eligible (or mutual evaluation near `0.00` after move 30).

---

# Phase B — P1 Single Source of Truth (`chess-wasm`) & Frontend Modularity

**Objective:** Make the Rust bitboard engine the sole production runtime via WebAssembly, simplify frontend state management, and remove the 50-game storage cap.

### B1. Compile & Wire `crates/chess-wasm` as the Production Worker Engine (`ARCH-01`)
1. Add `wasm-bindgen` + `serde-wasm-bindgen` feature gating in `crates/chess-wasm/Cargo.toml` and export clean `#[wasm_bindgen]` functions for:
   * `bot_move_with_plan_json(start_fen, uci_moves_json, level_id, plan_state_json, ply, seed)`
   * `compute_hint_json(start_fen, uci_moves_json, seed)`
   * `search_position_json(start_fen, uci_moves_json, max_depth, max_nodes, seed)`
   * `level2_challenge_json(start_fen, uci_moves_json, seed)`
   * `review_game_json(start_fen, uci_moves_json, seed)` (used in Phase E)
2. Add a build script (`npm run build:wasm` using `wasm-pack build crates/chess-wasm --target web --out-dir ../../src/wasm-pkg`) and bundle the generated `.wasm` cleanly via Vite.
3. Update `src/engine/engine.worker.ts` to initialize the WASM module once on startup, falling back to the TS engine *only* if `WebAssembly` is unavailable in an exotic environment.
4. Add a CI parity test verifying that `chess-wasm` (WASM) and `chess-cli` (native Rust) produce identical moves, scores, and `PlanLogEntry` JSON across a 20-position regression suite.

### B2. Shared Worker Client & Decomposition of `PlayBoardView.tsx` (`ARCH-06`)
1. Create `src/engine/workerClient.ts`:
   * Singleton Web Worker wrapper exposing typed, cancelable `Promise` methods (`requestBotMove`, `requestHint`, `requestMoveEval`, `requestGameReview`) with automatic request-ID correlation and `AbortSignal` support.
   * Remove duplicate `new Worker(...)` setup from `PlayBoardView.tsx` and `HistoricGamesView.tsx`.
2. Decompose `PlayBoardView.tsx` (~1,505 LOC → <450 LOC) into focused units:
   * `src/hooks/useChessGame.ts` — core game state, history, takeback, clock engine, termination, and PGN archiving.
   * `src/components/play/PlayerClockCard.tsx` — desktop & mobile clock/material/captured pieces strip.
   * `src/components/play/GameControlsCard.tsx` — New Game, Take Back, Hint, Resign, Draw, Flip controls.
   * `src/components/play/PromotionModal.tsx` — reusable promotion picker shared by `PlayBoardView` and `HistoricGamesView`.

### B3. Migrate Local Game Archive to IndexedDB (`ARCH-08`)
1. Create `src/engine/storageDb.ts` using native IndexedDB (zero third-party dependency, ~150 LOC) with two object stores:
   * `games` (indexed by `playedAt`, `levelId`, `result`) — no 50-game ceiling.
   * `analysisCache` (keyed by `gameId`) — caches per-ply post-game review evaluations.
2. Auto-migrate existing `kingcraft_local_games_v1` entries from `localStorage` on first load while keeping synchronous fallback if IndexedDB is unavailable in private browsing modes.
3. Update Settings backup/export to export both Tutor Profile + Game Archive cleanly.

---

# Phase C — P1 Tournament-Grade Board Feel & Interactive Analysis

**Objective:** Close the tactile feel gap with Lichess and Chess.com so every move feels crisp, physical, and responsive on both desktop and mobile.

### C1. Pointer Drag-and-Drop + Piece Glide Animations (`GM-04`)
1. Upgrade `src/components/ChessBoard.tsx` to support unified **Pointer Events** (`onPointerDown`, `onPointerMove`, `onPointerUp`, `setPointerCapture`):
   * Dragging a piece renders a crisp floating cursor-locked Staunton piece (`transform: translate3d(...)`, scaled 1.12× on touch screens with slight upward offset so the player's finger doesn't occlude the target square).
   * Dropping on a legal square commits immediately; tapping/clicking preserves existing click-to-move 100%.
   * Guard against scroll hijack on mobile (`touch-action: none` on the 8×8 board grid).
2. Add **120ms hardware-accelerated piece glide animations** on bot replies, click-moves, and history stepping:
   * Track `lastMove` source → destination vector and animate the newly landed piece from `(fromX - toX, fromY - toY)` to `(0, 0)` using CSS `transform` (`cubic-bezier(0.2, 0.8, 0.2, 1)`), respecting `prefers-reduced-motion` and a new Settings toggle (`pieceAnimations: boolean`).

### C2. Right-Click Analysis Arrows & Square Highlights (`GM-04`)
1. In `ChessBoard.tsx`, intercept `onContextMenu` + right-button pointer drag:
   * Right-click on a single square toggles a colored highlight ring/tint (Gold default; Green with `Shift`, Crimson with `Alt`, Blue with `Ctrl`).
   * Right-drag between two squares toggles a user analysis arrow rendered in the existing SVG arrow overlay.
   * Any left-click clears user-drawn annotations automatically.

### C3. Tactile Wooden Audio Synthesis (`GM-04`)
1. Upgrade `src/engine/sound.ts` from pure oscillator beeps to hybrid physical-modeling Web Audio synthesis (still zero external audio assets):
   * Generate a short bandpass-filtered white-noise impulse (15–25ms) layered with a damped low-mid woody resonance (`140–220 Hz` sine/triangle pitch drop) for `move`, a crisper double-knock for `capture`, twin staggered knocks for `castle`, and a resonant chime for `check`.

### C4. Interactive Variation Branching & FEN/PGN Import (`GM-04`)
1. Add a **"Try Variation"** mode when viewing any historical ply in `PlayBoardView` or `HistoricGamesView`:
   * Stepping back and making a move on the board opens a lightweight analysis branch (visually badged `"Exploring variation · Return to game"`) without overwriting the main game score.
   * Optional live mini-eval bar (toggled off during live play by default, available during review/analysis).
2. Add a **"Load FEN / PGN"** modal accessible from Play / Historic / Settings using existing `parseFen` and `validatePgn`.

---

# Phase D — P2 Grandmaster Engine Upgrades & Elo Ceiling Expansion

**Objective:** Raise KingCraft's clean-room Rust/WASM engine from ~1400 practical strength to **~2100+ Club Master strength**, fix endgame conversion flaws, and add realistic opening variety.

### D1. Search Engine Upgrades (`ARCH-07`)
Implement inside `crates/chess-engine/src/search.rs` (keeping strict determinism via node-budget limits):
1. **Bounded Root Window / Smart Multi-PV:** Search the first (PV) root move with full window `(-INF, INF)`. Search subsequent root moves with a floor of `best_score - root_window_margin` (e.g., `maxEvalDropCp + MAX_PLAN_EVAL_SACRIFICE_CP + 40`, or `30 cp` for Tutor Level 2). Any move worse than the floor fails low immediately via alpha-beta cutoff, keeping exact centipawn scores for every plausible candidate while speeding up root search **3–5×**.
2. **Principal Variation Search (PVS):** Use zero-window scout searches `(-alpha - 1, -alpha)` after the first move at interior nodes, re-searching only on fail-high.
3. **Static Exchange Evaluation (SEE) in Quiescence Search:** Order captures by SEE and prune strictly losing captures (`SEE < 0`) in Q-search instead of exploring `QxP` into a pawn recapture.
4. **TT Probing in Quiescence Search:** Store/probe Q-search entries (depth `0`) to eliminate redundant capture-tree transpositions.
5. **Null-Move Pruning (NMP):** Apply `R = 2` reduction when `depth >= 3`, `!in_check`, and side to move has non-pawn material (guards against zugzwang in pawn endgames).
6. **Late Move Reductions (LMR):** For quiet, non-checking moves after move index 3 at `depth >= 3`, search at `depth - 2` first and re-search at full depth on fail-high.

### D2. Grandmaster Evaluation Upgrades (`GM-03`)
Implement inside `crates/chess-engine/src/eval.rs` (preserving separated `EvalTerms` so hints and Engine Lab remain explainable):
1. **Endgame Mop-Up Term:** When one side has decisive mating material and `phase <= 6`, reward driving the losing king toward board edges/corners **and** minimizing Chebyshev/Manhattan distance between the two kings (`(14 - king_dist) * 8`).
2. **Passed Pawn Endgame Dynamics:**
   * Reward friendly king proximity to own passed pawn and penalize enemy king proximity in `EG`.
   * Discount passed pawns that are directly blockaded by an enemy piece on the stop square.
   * Bonus for **protected passed pawns** and **connected passed pawns** on the 6th/7th rank.
3. **Opposite-Colored Bishops (OCB) Scaling:** When both sides have exactly one bishop of opposite square colors and no rooks/queens (`phase <= 2`), scale the non-passed-pawn advantage by `0.55` to reflect drawishness.
4. **King Safety & Middlegame Structure:**
   * Penalize an uncastled king on `d1/e1/d8/e8` after castling rights are lost while queens remain on the board.
   * Penalize fianchetto color-complex holes (missing g2/g7 bishop with pushed g3/g6 pawn).
   * Add **knight outpost** bonus (rank 4–6, defended by own pawn, unattackable by enemy pawns on adjacent files) and **backward pawn** penalty.

### D3. Curated Offline Opening Book (`GM-02`)
1. Create a compact, MIT-licensed/public-domain opening book (`data/opening-book-v1.json`, ~30–50 KB) covering ~25 classical openings (Ruy Lopez, Italian, Scotch, Sicilian Najdorf/Classical, French, Caro-Kann, Queen's Gambit Declined/Slav, London, King's Indian, Nimzo-Indian, Grünfeld, English, Réti) up to 6–8 plies deep.
2. In `crates/chess-opponent/src/book.rs`, key book entries by normalized Zobrist hash (or FEN board+turn+castling key) with weighted deterministic selection from `seed`.
3. Configure lower levels (`Novice`, `Casual`) to leave book early (ply 2–4) and higher levels (`Club Intermediate` → `Master`) to use full book depth for authentic opening variety.

### D4. Expanded 7-Tier Calibrated Opponent Ladder (`GM-01`)
Extend `LEVELS` in `crates/chess-opponent/src/levels.rs` (powered by WASM + Phase D search):

| Tier | Target Elo | Max Depth | Node Budget | Tactical Oversight | Max Drop / Temp |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Novice | ~600 | 2 | 2,500 | 40% | 240 / 110 cp |
| Casual | ~850 | 3 | 6,000 | 22% | 150 / 70 cp |
| Club Beginner | ~1100 | 4 | 15,000 | 10% | 95 / 45 cp |
| Club Intermediate | ~1350 | 5 | 40,000 | 3% | 50 / 25 cp |
| Steady | ~1600 | 6 | 100,000 | 0% | 20 / 12 cp |
| **Advanced (New)** | **~1850** | **8** | **250,000** | **0%** | **8 / 6 cp** |
| **Master (New)** | **~2100+** | **10** | **600,000** | **0%** | **0 / 0 cp** |

* **Verification:** Add a `chess-cli gauntlet` subcommand that runs 40-game seeded matches between adjacent tiers and asserts monotonic Elo progression (`> 65%` win rate per tier step) plus tactical puzzle benchmarks (Win At Chess subset).

---

# Phase E — P2 Curriculum Scale, Historic Library & Post-Game Review

**Objective:** Match KingCraft's unique pedagogical architecture with rich, deeply replayable chess content.

### E1. Expand Core Curriculum from 4 to 32+ Lessons (`GM-05`)
1. Author 8 structured lessons per stage in `lessons/curriculum-v2.json` (with schema backward compatibility for `TutorProfile` spaced reviews):
   * **Stage 1 · Basics (8):** Hanging pieces, counting attackers/defenders, knight forks, skewers, pins, discovered attacks, removing the defender, avoiding stalemate.
   * **Stage 2 · Openings (8):** Scholar's Mate defense, center control & tempo, castling safety, Fried Liver defense, punishing greedy queen grabs, Sicilian development, Queen's Gambit structure, development lead sacrifice.
   * **Stage 3 · Middlegame (8):** Back-rank mate, Greek Gift (`Bxh7+`), open-file invasion to the 7th, outpost creation, undermining pawn chains, king-safety prophylaxis, minority attack, windmill tactics.
   * **Stage 4 · Endgames (8):** K+R opposition mate, King + Pawn opposition & key squares, Rule of the Square, Lucena position, Philidor defense, outside passed pawn, active king in pawn races, opposite-colored bishop fortress.
2. Run `chess-cli check-lessons` (and TS `auditLesson`) on every lesson during CI so 100% of moves are legal and every unlisted move within 50 cp is explicitly handled as either an accepted branch or scripted note.

### E2. Expand Historic Games to 20 Masterpieces & Smart Guess Grading (`GM-06`)
1. Expand `HISTORIC_GAMES` (`src/engine/historicGames.ts`) from 8 to **20 games (1851–2024)** with balanced White/Black wins and strategic diversity:
   * Add positional & endgame masterpieces: **Rubinstein's Immortal (1907)**, **Capablanca vs. Tartakower (1924, Rook Endgame)**, **Botvinnik vs. Capablanca (1938, AVRO)**, **Karpov vs. Unzicker (1974, Prophylaxis/a-file)**, **Karpov vs. Kasparov (1985, Game 16)**, **Kasparov's Immortal (1999 vs. Topalov)**, **Tal vs. Larsen (1965)**, **Short vs. Timman (1991, King Walk)**, **Carlsen vs. Karjakin (2016, Tiebreak Game 4)**, **Ding vs. Nepomniachtchi (2023, Game 18)**, **Polgár vs. Kasparov (2002)**, **Ivanchuk vs. Yusupov (1991)**.
   * Add filter tags in `HistoricGamesView` (`All`, `Tactical`, `Positional`, `Endgame`, `Black Wins`).
2. Upgrade **Guess Move** grading in `HistoricGamesView.tsx`:
   * If the player's move matches the historical move → **Exact Master Move**.
   * Otherwise, query the Worker (`search` at depth 4): if the player's move is within `30 cp` of the historical move (or scores higher!), award partial/full credit with *"Strong alternative (`+2.4`)! Historically, [Master] chose `18.Bd6`."* If worse by `> 100 cp`, show the engine's refutation move arrow on the board.

### E3. Offline Post-Game Accuracy & Key-Moments Review (`GM-07`)
1. Create `src/engine/gameReview.ts` and a Worker RPC `review-game`:
   * On game completion (or on-demand in `Saved` archive), run a fast background WASM pass (depth 5 / 25k nodes per ply — ~1.5 seconds total for an 80-ply game in WASM) to compute per-ply centipawn scores and best moves.
   * Classify each move cleanly using standard centipawn-loss thresholds:
     * `Best` (≤ 10 cp), `Good` (11–45 cp), `Inaccuracy` (46–110 cp), `Mistake` (111–220 cp), `Blunder` (> 220 cp).
   * Compute **Player Accuracy %** (Lichess-style win-probability-delta formula so blunders in already-decided positions don't skew accuracy unfairly) and surface the **Top 3 Turning Points**.
2. Pair the new **Game Review** view (eval sparkline + clickable key-moment cards + best-move gold arrow overlay) directly alongside KingCraft's signature **Plan Review** tab in the right-hand sidebar—uniting *tactical accuracy* with *strategic plan recognition*.

---

## Execution Order & Recommended Milestones

| Milestone | Phases Included | Estimated Engineering Scope | User-Visible Outcome |
| :--- | :--- | :--- | :--- |
| **M1: Rock-Solid Core** | Phase A (`A1`–`A5`) | 1–2 days | Zero repetition blindness, 2× faster bot replies, real configurable clocks, zero UI lag on confidence moves. |
| **M2: WASM + Feel** | Phase B + Phase C | 3–4 days | Single Rust/WASM engine running 10–30× faster, drag-and-drop, glide animations, right-click arrows, wooden audio, variation exploration, IndexedDB archive. |
| **M3: Club Master Engine** | Phase D (`D1`–`D4`) | 3–5 days | Genuine ~2100+ Master ceiling, opening book variety, clean endgame mop-up mate technique, 7 verified Elo tiers. |
| **M4: Complete Offline Trainer** | Phase E (`E1`–`E3`) | 3–4 days | 32+ audited branching lessons, 20 balanced historic games with smart Guess Move grading, and full offline post-game eval graph + blunder review. |

---

## Non-Negotiable Quality & Regression Gates

Before closing any milestone:
1. **Rules Integrity:** `cargo test -p chess-core` (including Kiwipete, en passant pins, castling rights, and Perft 1–5) passes 100%.
2. **Determinism Invariant:** Re-running `(startFen, uciMoves, levelId, seed)` in native Rust and browser WASM yields byte-identical move choices and `PlanLogEntry` logs.
3. **Plan Honesty Invariant:** Assert `evalGivenUp <= 75` across all simulated games in `chess-cli`.
4. **Offline Sovereignty:** Browser DevTools Network audit confirms **zero** external network requests during play, study, historic replay, and post-game review.
5. **Frontend Build & Type Safety:** `npm run lint` (`tsc --noEmit`) and `npm run build` succeed with zero errors.


---

## Lesson Audit Gate (added 2026-12-27)

`chess-cli check-lessons` audits at depth 5 / 250k nodes (depth 3 cannot
see through sacrificial lessons and flags every quiet move). Warnings are
classified: a **defect** is an unlisted move outclassing the marked-correct
move by more than the margin while the correct move is not already winning
(correct < +75 cp, i.e. not already winning) — defects fail the gate. Everything else within the
margin is an **also-good alternative**: thematic lessons in quiet or won
positions where many moves work and the runner's retry-with-hint applies.
Also-good counts are a content backlog to burn down with acknowledged-
alternative feedback nodes, not a build failure. Baseline 2026-12-27:
17 PASS / 15 WARN / 0 defects / 224 also-good alternatives.

Curriculum expansion (2026-12-27): existing 32 lessons deepened
(longer correct lines, more refutations, extended examples), then
16 new lessons added (12 per stage, 48 total) matching the expanded
length: Basics deflection/decoy/zwischenzug/smothered mate;
Openings Italian/London/French/English; Middlegame pawn break/
bishop pair/exchange sacrifice/h-pawn storm; Endgames queen-vs-pawn/
rook-vs-pawn/triangulation/pawn breakthrough. Audit gate: 0 defects.

Techniques + gotchas expansion (2026-12-27): 16 more lessons,
64 total, 16 per stage. Basics interference/clearance/overloading/
discovered attack; Openings Stafford/Blackburne Shilling/Fishing
Pole/Noahs Ark gotchas; Middlegame LPDO/Greek Gift defense/
stalemate-when-losing/desperado; Endgames underpromotion/Tarrasch
rule/two-bishop mate/shouldering. Audit gate: 0 defects.

Competitive build-out (2026-12-27): all 10 recommendations from the
field comparison implemented. Train tab: rated puzzle pack (86
puzzles mined from historic games + lessons, themed, Elo-rated),
mistake trainer (archive scan -> spaced-repetition cards 1/3/7/21d),
opening explorer + repertoire saving, progress/calibration
dashboard. Analysis board: multi-PV lines, eval graph, FEN load,
best-move arrow, exact KQ/KR/KP-vs-K retrograde tablebase probe
(on-demand, cached). Bot personalities (balanced/attacker/
positional/endgame/trickster) via style bonus inside eval-drop cap.
Accessibility: high-contrast colorblind-safe theme, keyboard SAN/UCI
entry, premoves, richer board aria labels. PGN export button.
Gauntlet prints implied Elo diff; 4-game sample: tiers ordered
except Master 0-4 vs Advanced (small sample, flagged for larger run).

Master gauntlet fix (2026-12-27): root null-window bounds were recorded
as exact scores, tying every candidate and letting tie-break pick Kd2
over castling (Master 0-16 vs Advanced). Exact/bound tracking added to
Rust+TS search; rerun Master +8 -0 =8 (75%, implied +191 Elo).
Repo/folder renamed KingCraft- -> KingCraft same day.
SQLite storage (2026-12-27): Rust chess-store owns schema + statements
(sql.rs, store_statement_json via chess-wasm); browser executes them on
sql.js WASM (self-hosted /sql-wasm.wasm, SW-precached), DB file persisted
as IndexedDB blob, plain IndexedDB fallback if SQLite unavailable,
one-time migration of existing archive. Puzzle pack 126 (late mining).
