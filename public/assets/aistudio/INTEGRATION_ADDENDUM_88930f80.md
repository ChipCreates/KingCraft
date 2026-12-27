# Integration Addendum v1.2 (`sovereign-chess`)

*Companion to `Sovereign chess vision and architecture.md` and `Chess tutor design document.md`. Where anything below refines those documents, this addendum takes precedence.*

## 1. Opponent Plans, Level Isolation & Honesty Log (`chess-opponent`)
- **Launch plan set (3):** `open-file`, `attack-king`, `push-passed-pawn`. Build and playtest `open-file` and `attack-king` first.
- **Plan vs. Target separation:** Keep `plan` stable (`"open-file"`, `"attack-king"`, `"push-passed-pawn"`) and store its concrete object separately in `target` (e.g., `"c-file"`, `"white-king"`, `"d5-pawn"`, or `null`).
- **Cooldown & switching:** Initial minimum hold is **8 plies** (4 bot moves / 4 player moves) before reconsidering a switch; adjust upward (12–16 plies) if Phase 5 testing shows players need more moves to notice the goal. An explicit abandon condition overrides the cooldown immediately.
- **Plan vs. Level isolation:** Run move selection twice with the same seed—once with the plan bonus applied and once without it:
  - `planChangedChoice`: `true` only when the two runs produce different moves.
  - `evalGivenUp`: integer **centipawns** (difference between the no-plan choice and the plan choice; positive when the plan move scores lower).
  - **Cap:** `maxPlanEvalSacrificeCp = 75` centipawns (tunable during self-play).
- **Log scope:** Bot moves only.

## 2. Lesson Schema v1 (`chess-tutor`)
- `root` is an array of branch nodes.
- Player nodes use `"role": "player"` with `"correct": true | false`.
- Opponent reply nodes use `"role": "opponent"` (no `correct` field).
- Unlisted legal moves keep the board at the current position, do not advance the lesson, offer a retry/hint, and are logged separately from scripted refutations.

## 3. Look-Ahead Levels 1 & 2 (`chess-tutor`)
- **Level 1 (Name opponent captures):** Generated directly from `chess-core` after the player's move (all legal capturing moves for the opponent).
- **Level 2 (Predict the reply):** Uses `chess-engine` alone (not `chess-opponent`) with a fixed node limit and seed. Acceptable reply set = every legal reply within `level2MarginCp = 30` of the engine's best move. Accept any player guess in that set, and play a move from that same set.

## 4. Confidence Ratings & Spaced Review (`chess-tutor`, `chess-store`)
- Tutor exercises first; live-game ratings deferred until after the plan-review screen lands.
- Store `movePath` (SAN sequence from root), `lessonVersion`, `hintsUsed`, and `firstAttempt` (`true`/`false`). Calibration counts **only `firstAttempt: true`**.
- Spaced review schedule: 1, 3, 7, and 21 days (reset to day 1 on a miss).

## 5. Deferred Items Log
- **Phase 4 — Unlisted winning moves:** Have `chess-cli` flag lessons where an unlisted legal move scores close to the marked `correct: true` move.
- **Phase 4 — Confidence record shape for Levels 1 & 2:** Decide how generated Level 1 (capture set) and Level 2 (predicted reply) answers are stored alongside `movePath`.
- **Phase 5 — Negative `evalGivenUp`:** Specify what to record if the plan move scores higher than the no-plan choice (clamp to `0` vs. signed centipawns).
