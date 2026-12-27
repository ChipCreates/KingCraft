# Sovereign chess: vision and architecture

Prepared by Claude · December 26, 2026

An open source chess game and tutor that belongs entirely to the person playing it. It runs on their machine, teaches them patiently and gives them an opponent worth reading.

## Vision

**Sovereign** here means no account, no ads, no tracking and no server required. The player’s games and progress stay in files they can read, copy and delete. Anyone can build the game from source.

**Who it is for:** beginners through casual players who want to improve without being sold to or judged.

**The promise:** every session teaches one thing and asks the player to look one move further than before.

### Principles

1. Offline first. Every core feature works with no connection.
2. The player thinks before the computer speaks.
3. Weak opponents play believably, not randomly.
4. The game never claims a reason it did not actually use.
5. Every rule, asset and lesson has a traceable origin.

### What makes it different

- **Opponent with a confessed plan.** It commits to a goal, plays toward it and shows its thinking after the game.
- **Confidence ratings.** The player says how sure they are, then sees where that was wrong.
- **Look-ahead training** that runs through every stage of the tutor.

I found no product with the first two in my earlier searches. That does not prove none exists, and I saw no players asking for them.

### Not in version 1

Online play, accounts, leaderboards, variants, a large game database and top-level engine strength.

## Architecture

This design assumes a Rust core with a web front end and a Tauri desktop shell, the same pattern as Tabula.

### Layers

Dependencies point downward only. The rules crate depends on no other crate in the project.

![Diagram: Everything rests on one rules core (Module layers and dependencies)](images/chart-1ed3a3e1465e82e7.png)

+ Arrows mean depends on
+ Desktop shell (Tauri)
+ Web app
+ chess-wasm
+ chess-opponent
+ chess-tutor
+ chess-store
+ chess-engine
+ chess-core (highlighted)
+ Desktop shell (Tauri) → Web app
+ Web app → chess-wasm
+ chess-opponent → chess-engine
+ chess-tutor → chess-engine
+ chess-engine → chess-core
+ chess-store → chess-core
+ chess-wasm → chess-opponent, chess-tutor, chess-store

| Module | Responsibility | Depends on |
| --- | --- | --- |
| chess-core | Board, legal moves, game end, FEN, PGN | nothing |
| chess-engine | Search and evaluation | core |
| chess-opponent | Levels, personalities, plans | core, engine |
| chess-tutor | Lessons, hints, review schedule, look-ahead | core, engine |
| chess-store | Profile, saved games, export and import | core |
| chess-wasm | Single interface for the front end | all above |
| chess-cli | Tests, lesson checks, self-play | all but wasm |
| web app | Board, lesson screens, settings | chess-wasm |
| desktop shell | Tauri packaging and file access | web app |

### Rules core

- Write `rules.md` first, pinned to the FIDE Laws of Chess, then code to it.
- State is a value: position, side to move, castling rights, en passant square, move clocks and repetition history.
- Start with bitboards and incremental position hashing.
- Prove move generation with perft. From the start position, depths 1 to 5 are 20, 400, 8,902, 197,281 and 4,865,609.

### Engine

- Iterative deepening alpha-beta search, transposition table and capture search.
- A hand-written evaluation whose terms stay separate, so the tutor and opponent can report them.
- Search runs in a Web Worker so the board never freezes. It takes a node limit for repeatable strength.
- All randomness is seeded, so any game can be replayed exactly.

### Opponent

**Levels.** The engine scores several candidate moves. The level decides how far from the best it may choose and which kinds of threat it tends to overlook. Calibrate the levels by self-play, then with real beginners.

**Plans.** Each plan is a small goal with its own scoring bonus, such as attacking the king, taking an open file, winning a weak pawn or pushing a passed pawn. The opponent picks one that fits the position. It abandons the plan only under a stated condition, such as losing material.

**Honesty rule.** For each move, record the active plan and whether the plan bonus changed the choice. The after-game review reads only from that record.

```json
{ "ply": 17, "plan": "open-c-file", "move": "Rc8",
  "planChangedChoice": true, "evalGivenUp": 0.15 }
```

### Tutor

- Lessons are data files, checked by chess-cli for legal positions and engine-verified answers.
- Each lesson runs idea, example, guess, play out, then review.
- Spaced review starts simple: 1, 3, 7 and 21 days, resetting after a miss.
- Look-ahead levels: spot captures, predict the reply, solve three moves on a still board, compare two candidates.

### Data

| Data | Format | Where it lives |
| --- | --- | --- |
| Games | PGN | Player’s device |
| Positions | FEN | Inside lessons and saves |
| Lessons | Versioned JSON packs | Shipped with the game, user packs allowed |
| Profile and review schedule | Versioned JSON | IndexedDB on web, a plain file on desktop |
| Plan record | JSON beside the PGN | Player’s device |

One export button produces everything. On the web, warn that clearing browser data erases progress and offer a backup.

### Privacy and security

- No network calls after the game loads, and a content security policy that enforces it.
- A service worker or the desktop build provides offline use.
- Treat imported PGN and lesson packs as untrusted: limit size, validate and never run their text as code.

## Licensing

I am not a lawyer. Check these choices before release.

| Part | Proposed license |
| --- | --- |
| Code | MIT |
| Original lessons and artwork | CC BY-SA 4.0 |
| Game data from Lichess broadcasts | Separate pack, CC BY-SA 4.0 with credit |

Keep GPL engines such as Stockfish out of the shipped build if the code is to stay MIT. Use one only as a separate tool for checking lessons. Record every asset and data source in `PROVENANCE.md`.

## Build phases

| Phase | Deliverable | Done when |
| --- | --- | --- |
| 1 | rules.md and chess-core | Perft and rule tests pass |
| 2 | Engine and command line play | It plays full legal games |
| 3 | Web board and levels | A beginner can finish and enjoy a game |
| 4 | Tutor with one lesson per stage | Testers complete all four unaided |
| 5 | Plans, review screen, confidence ratings | Testers can name the opponent’s plan more often over time |
| 6 | Desktop build, offline web, export | Works with networking off |
| 7 | Full curriculum and release | Every lesson passes checks |

## Main risks

- **Believable weakness is hard.** Test levels with beginners early, in phase 3.
- **Plans may look like noise.** Prototype two plans and confirm people can detect them before building more.
- **Writing lessons takes the longest.** Settle the format with four lessons first.

## Open decisions

- The game’s name.
- Web first or desktop first.
- Whether to accept outside engines through the UCI protocol in the desktop build.
