# KingCraft Remediation Plan

**Date:** December 27, 2026
**Source:** External complete code audit of `ab91d76` (source-level; build/tests not executed by auditor), verified against the code on Leviathan by Lotus the same day.
**Status:** Approved direction by Chip, 2026-12-27. Decisions recorded below.

## Verified findings

The audit is substantially correct:

1. **P0 — Rust does not drive normal gameplay.** The worker loads WASM and reports
   `runtime: wasm`, but bot moves, planned moves, hints, search, look-ahead, and
   game review execute in TypeScript. Only player-move evaluation delegates to Rust.
   The five personality styles exist only in TypeScript.
2. **Historic archive is 50 games, not 80** (20 core + 30 extended). The "80"
   claim propagated into README, About, greyharbor.net Chapter Five, and launch
   posts without a recount.
3. **Backup import writes to the IndexedDB fallback** (`storage.ts` line ~195)
   while reads hit SQLite first — imported games can be invisible.
4. **Deletion does not sync the fallback archive** — deleted games can reappear
   and remain after explicit deletion (privacy promise).
5. **SQLite persistence is debounced 250 ms and errors are absorbed** — a save
   can report success before the blob is durable.
6. **Worker has no crash recovery** — failed worker reference and init flag are
   never reset; no timeouts; cancellation discards responses but not computation.
7. **FIDE adjudication gaps:** threefold/50-move treated as automatic (FIDE:
   claimable); fivefold/75-move automatic draws missing; KNN vs K not recognized
   as dead; timeout test counts minor pieces instead of mating possibility;
   FEN parser accepts castling rights without king/rook and incomplete en
   passant state (panic/corruption risk); null moves advance the halfmove clock.
8. **Tauri CSP is `null`.** CI builds but runs no tests. npm install requires
   `--legacy-peer-deps`. README "zero network calls" overclaims first-load/update
   downloads. Elo labels are unanchored estimates. `analyzeGame()` truncates
   silently on illegal UCI instead of failing with the offending ply.

## Chip's decisions (2026-12-27)

- **Historic games: author 30 more** so the advertised 80 becomes true, rather
  than correcting the claim down to 50. Games chosen to teach; every move
  sequence validated legal before shipping.
- **Draws: FIDE-exact.** Claimable threefold and 50-move (Claim Draw action for
  the player; bot claims when it benefits), automatic fivefold and 75-move.
- **Plan doc first**, then implementation in release-sized phases.

## Phase plan

### v0.1.1 — Honesty and data safety (no gameplay change)

- [ ] Author 30 additional historic games (total 80), annotations included,
      legality-validated; update archive counts in UI/docs if derived.
- [ ] Backup import through the authoritative SQLite path; validate the full
      backup (games + tutor profile records) before committing anything.
- [ ] Deletion/clear synchronized across SQLite and IndexedDB fallback.
- [ ] Awaited SQLite persistence for important mutations; propagate errors;
      lifecycle flush as secondary safeguard.
- [ ] Worker crash recovery: terminate/reset failed worker, recreate on next
      request, request timeouts, distinguish failure from null result.
- [ ] README wording: "No accounts, advertisements, tracking, or third-party
      runtime services. Works offline after its assets are installed."
- [ ] CI quality gate: `cargo test --workspace`, `check-lessons`, tsc/lint in
      GitHub Actions before Pages deploy and release builds.
- [ ] `analyzeGame()` fails explicitly with offending ply on illegal UCI.

### v0.2.0 — Rules correctness (FIDE-exact)

- [x] Claimable draws: threefold repetition and 50-move rule claimable by the
      player (Claim Draw button) and by the bot when beneficial; automatic
      fivefold repetition and 75-move rule. `FivefoldRepetition` and
      `SeventyFiveMoveRule` result types; rules.md updated to match.
- [x] Insufficient material: add KNN vs K (and audit same-color bishops) in
      Rust and TypeScript with regression tests.
- [x] Timeout adjudication: position-aware mating-possibility test replacing
      the minor-piece count; FIDE edge-case tests.
- [x] FEN hardening: validate king/rook home squares for castling rights,
      en passant target occupancy and captured pawn, duplicate flags,
      malformed fields; errors, never panics; negative tests both runtimes.
- [x] Null-move search must not advance the real halfmove clock.
- [x] Repetition/draw/timeout test suites; canonical perft in CI.

### v0.3.0 — One authoritative engine

- [x] Port all five personality styles (balanced, attacker, positional,
      endgame, trickster) to Rust opponent.
- [x] Golden parity tests: fixed positions/seeds/levels/styles, Rust vs
      TypeScript decisions compared before any routing change.
- [x] Route bot-move, bot-move-planned, hint, engine search, look-ahead, and
      game review through Rust/WASM in the worker.
- [x] Runtime indicator reports the implementation actually used per operation.
- [x] TypeScript engine retained only as fallback/test reference, then retired
      from production gameplay.
- [x] Cooperative cancellation for long searches (abort/cancelAll terminates and recreates worker; SharedArrayBuffer unavailable without COOP/COEP on GitHub Pages). Android WASM benchmark done on ONN 7in tablet (MT8786): Master 5.32s, Advanced 2.13s, Steady 1.13s, hint 0.24s, all runtime wasm; perf tuning 2026-12-27: bot delay floor 450->180ms, Play/Historic keep-alive+memo (tab return Play 89-111ms -> 69-92ms, Historic 271-347ms -> 184-224ms), release APK 8.7MB, cold start ~330ms.
- [x] Tauri restrictive CSP compatible with local WASM (self-only, wasm-unsafe-eval, worker blob, Tauri ipc; no remote origins; headless CSP-header smoke clean).
- [x] Resolve npm peer-dependency conflict (esbuild ^0.28 aligns vite); `--legacy-peer-deps` removed from workflows/README; clean npm ci verified.
- [x] External Elo anchoring gauntlet (2026-12-27, Stockfish 19 UCI_Elo; labels corrected, see docs/elo-anchoring.md)
      difficulty estimates.

## Principles

- One authoritative chess engine. One authoritative game history. One
  authoritative archive. Multiple presentations.
- Protect the differentiators: confessed opponent plans with honesty log,
  confidence calibration, connected offline learning environment.
- No new feature sprawl during remediation. Documentation updated in the same
  pass as every code change.
- Each phase ships as its own release with verification (tests, perft,
  check-lessons, live smoke) before being called done.

## Engineering contracts (added 2026-12-27, external review + Lotus verification)

1. **Atomic backup import:** validation completes before any persistent change;
   games + tutor records import in one SQLite transaction; any write failure
   rolls back the whole import. IndexedDB fallback updates only after the
   authoritative commit; a fallback failure is reported and recoverable and
   must not make the SQLite import appear failed.
2. **Deletion semantics:** success means absent from the authoritative archive
   and unable to reappear via fallback recovery. Fallback sync failure is
   surfaced and marks reconciliation necessary — never silent success.
3. **Worker failure is a distinct result:** explicit success / invalid-request /
   timeout / cancellation / worker-failure outcomes. `null` is never overloaded
   to mean failure. Diagnostic output records the implementation actually used
   per engine operation.
4. **FIDE edge cases:** draw claims tested both on the current position and on
   an announced legal move creating the repetition/halfmove count; bot claims
   only when beneficial under its policy; automatic fivefold/75-move take
   precedence. Timeout uses the FIDE possible-checkmate-by-any-legal-sequence
   test, not a material count.
5. **Historic games are authored content:** provenance, legal move sequence,
   annotations, teaching objective per game; validation replays every ply from
   the initial position, rejects illegal moves, verifies final position,
   result, and annotation move references.

### Correction: KNN vs K

The audit and follow-up review call KNN vs K a dead position. Under FIDE
Art. 5.2.2 that is not correct: a dead position requires that checkmate be
impossible by *any* legal sequence, and KNN can deliver checkmate with
cooperation (mate positions exist; it cannot be *forced*). USCF treats KNN
as insufficient material, FIDE does not make it an automatic draw. Since
Chip chose FIDE-exact, KNN vs K must NOT become an automatic draw, and a
timeout against KNN stands as a win for the KNN side under the
possible-checkmate test. Same-colour-bishop positions remain dead only where
mate is genuinely impossible by any legal sequence. This supersedes the
v0.2.0 KNN checkbox above: replace with tests pinning FIDE behavior.

## Release gates (mandatory before tagging)

| Release | Required evidence |
|---|---|
| v0.1.1 | Backup round-trip + rollback tests, deletion/recovery tests, worker restart tests, all 80 games legally replayed, CI green |
| v0.2.0 | Rust + TypeScript rules tests, canonical perft, draw-claim + timeout edge cases, malformed-FEN tests |
| v0.3.0 | Golden parity results, all gameplay ops confirmed on Rust/WASM, cancellation tests, Android benchmark, restrictive CSP smoke test |


## v0.3.0 core status (2026-12-27, Chip directed Rust authoritative now)

Done: personalities ported to Rust (`StyleId`/`style_bonus_cp`, equivalent
formulas, integer truncation); camelCase WASM DTOs matching TS interfaces;
worker routes bot-move, bot-move-planned, hint, engine-move, lookahead-l2,
evaluate-player-move through Rust/WASM; game review orchestrated in TS
(status/classification/accuracy) with every node search computed by Rust;
per-operation runtime reporting (`wasm` only when Rust executed it);
diagnostic last operation+runtime in workerClient. TS fallback retired
2026-12-27 (track B): worker/client require WASM, unavailable state +
retry banner in UI, TS engine files deleted, tablebase ported to Rust,
TypeScript strict mode on, Cargo.toml repository URL corrected.

**Golden parity criteria:** exact Rust/TS move equality is not required
(search implementations legitimately differ in tie-breaking); parity =
legal move, determinism for identical (position, seed, level, style),
eval drop within level cap, plan honesty fields consistent
(`planChangedChoice` matches move vs baseline, `evalGivenUp <= 75`),
candidates sorted/present. Golden set: start, tactical middlegame,
endgame, mate-in-1, promotion, castling, en passant history x 5 styles
(`golden_parity_positions_legal_deterministic_honest` in chess-wasm tests,
runs in CI quality gate via `cargo test --workspace`).

Elo anchoring done 2026-12-27 (docs/elo-anchoring.md). Android benchmark done (ONN tablet, see above); TS fallback retired (see above).

## v0.2.0 status (2026-12-27, Chip directed proceed)

Done: FIDE-exact draw adjudication in Rust chess-core + TS mirror
(claimable threefold/50-move incl. announced-move claims, automatic
fivefold/75-move with checkmate precedence, Claim Draw button, bot claim
policy eval <= +50cp); dead-position exact (KNN vs K not automatic, pinned
by tests); timeout possible-checkmate test (cooperative helpmate search
for blocked structures, conservative on budget); FEN hardening both
runtimes with negative tests; null-move preserves halfmove clock both
runtimes; search draw scoring documented; WASM snapshot exposes
can_claim_draw/claim_reason; TS rules parity script `scripts/check-rules.ts`
in CI quality gate. rules.md updated.

## Growth levers (2026-12-27, track C)

Done: historic archive list virtualized (windowed rows + spacers, arrow-key
navigation, aria-posinset/setsize; ~20 of 80 rows mounted per panel instead
of all 80 in both desktop sidebar and mobile drawer); repertoire drill loop
(Repertoire tab in Train: due queue from saved lines, 1/3/7/21-day SRS,
feedback, remove; pre-existing saved lines surface as due); tablebase
coverage extended with exact KBNvK + KBBvK retrograde solver (canonical
symmetry states, on-demand solve + cache, verified longest mates 33/19);
ported to Rust 2026-12-27 (`crates/chess-engine/src/tablebase_extra.rs`,
worker `tablebase` op, TS solver deleted — last TS computation retired;
checks via `scripts/check-tablebase.ts` -> Rust tests);
puzzle pack expanded 126 -> 252 (`scripts/mine-puzzles.py`, forcing
sequences from historic scores + lesson main lines, all solutions
replay-validated legal/canonical SAN, FEN-deduped, ratings by documented
depth/sacrifice/alternatives heuristic).

## Curriculum also-good burn-down (2026-12-27)

Basics (59a3c76): 72 authored, backlog 1623 -> 1451 (Basics 276 -> 104).
Openings (0fa89df): 117 authored, backlog 1451 -> 1140 (Openings 557 -> 246).
Middlegame (b922cdc): 87 authored, backlog 1140 -> 913 (Middlegame 476 -> 249).
Endgames: 99 authored, backlog 913 -> 802 (Endgames 314 -> 203).
Cap ~8 alternatives/lesson prioritized by engine score, lesson-by-lesson
feedback, root alternatives that skip the taught idea marked not-correct
with steering feedback, every authored move legality/SAN-validated with
python-chess, check-lessons 0 defects at each stage. Remainder is mostly
waiting moves in already-decided positions.
