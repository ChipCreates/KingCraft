# Elo anchoring — measured tier strength

KingCraft's seven opponent tiers were originally labeled with unanchored
estimates (Novice ~600 … Master ~2100). On 2026-12-27 they were measured
against an external reference and the labels were corrected to the
evidence. The engine was substantially stronger than its labels at every
tier above Novice.

## Method

- Reference: **Stockfish 19** (official release `sf_19`,
  `stockfish-linux-x86-64-universal`, downloaded from the official
  GitHub release; binary kept outside the repo — Stockfish is GPLv3 and
  is never bundled or shipped with KingCraft, see PROVENANCE.md).
- Stockfish limited via UCI `UCI_LimitStrength` + `UCI_Elo`
  (supported range 1320–3190), 1 thread, 64 MB hash, **200 ms/move**.
- KingCraft played at its shipped per-tier node budgets (native Rust,
  Balanced style, opening book on), seeds varied per game.
- 8 varied opening positions, colors alternated, FIDE adjudication via
  chess-core status (mate, stalemate, fivefold, 75-move, dead position);
  KingCraft claims threefold/50-move under its app policy (eval ≤ +50cp).
  Runtime bounds: resign adjudication below −1000cp, dead-equal draw
  adjudication after ply 120, 200-ply cap.
- Harness: `chess-cli elo-anchor --stockfish <LOCAL_BIN>` (dev-time only).
- 24 games per Stockfish pairing; two pairings per tier where the first
  result was lopsided (bracketing). Tiers below Stockfish's 1320 floor
  were chained: 40 games vs the adjacent KingCraft tier, subtracted from
  that tier's anchored value.
- Implied Elo from score fraction (logistic), 95% Wilson interval.

## Results (2026-12-27, seed 20261227; Advanced bracket seed 777)

| Tier | Old label | vs Stockfish | W-D-L | Implied Elo (95% CI) |
|---|---|---|---|---|
| Master | 2100 | 2100 | 21-0-3 | 2438 (2239–2637) |
| Master | 2100 | 2400 | 16-3-5 | 2572 (2421–2724) |
| Advanced | 1850 | 1850 | 14-3-7 | 1954 (1813–2096) |
| Advanced | 1850 | 2000 | 17-1-6 | 2172 (2021–2324) |
| Steady | 1600 | 1600 | 20-1-3 | 1907 (1719–2095) |
| Steady | 1600 | 1850 | 11-3-10 | 1864 (1729–2000) |
| Club Intermediate | 1350 | 1400 | 20-0-4 | 1680 (1501–1858) |
| Club Intermediate | 1350 | 1650 | 11-3-10 | 1664 (1529–1800) |
| Club Beginner | 1100 | 1320 | 13-3-8 | 1393 (1255–1532) |
| Club Beginner | 1100 | 1450 | 9-3-12 | 1406 (1270–1543) |

Chain below the Stockfish floor (40 games each, stronger tier first):

| Pairing | W-D-L | Difference (95% CI) |
|---|---|---|
| Club Intermediate vs Club Beginner | 35-1-4 | +359 (195–523) |
| Club Beginner vs Casual | 35-1-4 | +359 (195–523) |
| Casual vs Novice | 35-3-2 | +407 (225–589) |

Pooled estimates: Master ≈2505, Advanced ≈2060, Steady ≈1886,
Club Intermediate ≈1672, Club Beginner ≈1400, Casual ≈1041
(1400 − 359), Novice ≈634 (1041 − 407).

## Labels adopted

Rounded conservatively (below pooled point estimates where the interval
is wide): **Novice 650, Casual 1000, Club Beginner 1400,
Club Intermediate 1650, Steady 1850, Advanced 2050, Master 2450.**
Updated in `crates/chess-opponent/src/levels.rs` and
`src/engine/types.ts`. Every tier except Novice had a 95% interval
excluding its old label; Novice's label was essentially correct.

## Limitations — read before quoting these numbers

- These are ratings **on Stockfish's UCI_Elo scale at 200 ms/move**, not
  FIDE ratings. Stockfish's limited-strength calibration is approximate
  and time-control dependent; at longer time controls the same UCI_Elo
  setting plays differently.
- 24–48 games per tier gives wide intervals (±100–200). The labels are
  honest approximations, not precise measurements.
- KingCraft strength is node-budget based, so it is roughly
  device-independent; Stockfish at fixed movetime is not — on slower
  hardware the reference would be weaker and KingCraft would measure
  higher.
- Opening pool is small (8 positions) and both engines use books;
  results could shift with a broader opening suite.
- Adjudications (resign/draw/ply cap) bound runtime and slightly
  compress score fractions toward draws in hopeless/dead positions.

Re-run after any search/eval/budget change:
`cargo run --release -p chess-cli -- elo-anchor --stockfish <PATH>`.
