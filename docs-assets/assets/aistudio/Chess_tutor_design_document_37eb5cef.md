# Chess tutor design document

Prepared by Claude · December 26, 2026

The tutor teaches basics, openings, middlegame tactics and endgames from both sides of the board, with look-ahead practice running through all of them. Lessons draw on free books and real master games.

## Audience and principles

This plan assumes beginners through casual players. Change that and the lesson order and wording should change too.

- Each lesson teaches one idea.
- The player moves pieces more than they read.
- Every position and answer is checked with an engine before release.
- Lessons work offline, with no ads.
- Lesson text is written fresh, in plain language and modern notation.

## Lesson format

1. **Idea.** A few sentences and one picture of the pattern on the board.
2. **Example.** A position from a real game or a simple constructed one.
3. **Guess the move.** The player tries, with hints in stages.
4. **Play it out.** The player finishes the position against the engine.
5. **Review.** The position returns a few days later, sooner if it was missed.

## Curriculum

### Stage 1: Basics

- Board, pieces, how each moves, and relative value
- Check, checkmate and stalemate
- Castling, en passant and promotion
- Attacked and defended pieces: stop leaving them hanging

### Stage 2: Openings

- Control the center, develop pieces, castle early
- As White: the Italian Game (1.e4 e5 2.Nf3 Nc6 3.Bc4)
- As Black against 1.e4: 1…e5
- As Black against 1.d4: the Queen’s Gambit Declined (1.d4 d5 2.c4 e6)
- Common early traps, shown from both sides

### Stage 3: Middlegame tactics and planning

- Forks, pins and skewers
- Discovered attacks and double check
- Back-rank mates and removing the defender
- Open files, weak squares, pawn structure and making a plan

### Stage 4: Endgames

- Queen mate, then rook mate
- King and pawn: opposition and the square of the pawn
- Passed pawns and active kings
- Rook endings, including the Lucena and Philidor positions

To cover both colors, mirror the example positions and have the player defend as well as attack.

## Look-ahead track

The core habit: before moving, check the opponent’s checks, captures and threats.

| Level | Exercise |
| --- | --- |
| 1 | After choosing a move, say what the opponent can capture |
| 2 | Predict the reply before the engine plays it |
| 3 | Solve a three-move line while the pieces stay still on screen |
| 4 | Compare two candidate moves and pick the reason one is better |

At any level the player can rate their confidence before seeing the answer. Over time this shows where they are too sure or not sure enough.

## Master games to start with

These come from my background knowledge. Check each move score against a game database before using it.

| Game | Lesson it suits |
| --- | --- |
| Morphy vs. Duke of Brunswick and Count Isouard, Paris 1858 | Development, pins, open lines |
| Anderssen vs. Kieseritzky, London 1851 | Attack and sacrifice |
| Steinitz vs. von Bardeleben, Hastings 1895 | Calculating a forcing attack |
| Capablanca vs. Tartakower, New York 1924 | Active king and rook in the endgame |
| D. Byrne vs. Fischer, New York 1956 | Looking several moves ahead |

## Lesson data

Store lessons as data files so new ones need no code changes. A sample back-rank lesson:

```json
{
  "id": "tactics-backrank-01",
  "stage": "middlegame",
  "title": "The back-rank mate",
  "idea": "A king boxed in by its own pawns can be mated along the last row.",
  "fen": "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1",
  "solution": ["Re8#"],
  "hints": ["Where can the black king go?", "Use the rook on the open file."],
  "source": "constructed"
}
```

## Licensing

I am not a lawyer. Check these terms before releasing or selling the game.

| Material | Terms as I found them | Use in the tutor |
| --- | --- | --- |
| Capablanca, Chess Fundamentals | Public domain; the GitHub edition is CC0 | Adapt freely |
| Edward Lasker, Chess Strategy | Public domain in the USA | Adapt, minding other countries |
| Wikibooks Chess (old PDF) | GNU Free Documentation License | Adapting carries the same license |
| Farnsworth, Predator at the Chessboard | CC BY-NC-ND | Recommend it to players; do not adapt it |
| Lichess broadcast games | CC BY-SA 4.0 | Credit and share alike |
| Lichess database exports | CC0 | Extra practice positions |
| Lumbra’s Gigabase | CC BY-NC 4.0 | Not for a commercial game |

For classic games, use the moves and players only, not another writer’s notes. If you bundle the Stockfish engine, its GPL license adds obligations, including offering source code.

## Build order

1. Board, rule checking and the lesson file loader.
2. One lesson from each stage, plus look-ahead levels 1 and 2.
3. Test with a few players and fix the lesson format.
4. Engine play-out and spaced review.
5. Fill out the curriculum, then add look-ahead levels 3 and 4.

## Open decisions

- Which language and platform the game uses.
- Whether the game will be free or sold.
- How weak and human-like the practice opponent should be.

## Sources

These are the sources the research drew on, as of December 26, 2026. I worked from web search results and excerpts. I did not read the books cover to cover. Searches turned up little or nothing directly from Reddit or X.

### Books

- [Chess Fundamentals, José Raúl Capablanca](https://github.com/lordlinks/Chess_Fundamentals)
- [Chess Strategy, Edward Lasker](https://www.gutenberg.org/ebooks/5614)
- [Wikibooks Chess](https://upload.wikimedia.org/wikipedia/commons/e/e4/Chess.pdf)
- [Predator at the Chessboard, Ward Farnsworth (Creative Commons article)](https://creativecommons.org/2007/10/05/chess-tactics-cc-licensed-chess-guide/)

### Game and opening data

- [Lichess open database](https://database.lichess.org/)
- [Lumbra’s Gigabase](https://lumbrasgigabase.com/en/)
- [Lichess chess-openings](https://github.com/lichess-org/chess-openings)

### Software, apps and roundups

- [ChessBase alternatives compared](https://www.pgnbase.com/compare/chessbase-alternatives)
- [Best chess analysis software, ChessVox](https://chessvox.com/blog/best-chess-analysis-software)
- [AI chess coach apps compared](https://aitoolsbakery.com/blog/best-ai-chess-coach-apps/)
- [Best chess apps in 2026, LearnChess](https://learnchess.ai/blog/best-chess-apps-2026)
- [What’s new on Chess.com](https://www.chess.com/blog/Product/whats-new-on-chess-com)
- [Open-source chess software list](https://lichess.org/@/CyberShredder/blog/open-source-chess-software/viWFcTCo)
- [Opponent Prep](https://chessrank.org/opponent-prep)
- [ChessHop](https://apps.apple.com/us/app/chesshop/id6760942488)
- [Chester AI Chess](https://www.chesterchess.com/)
- [CiaoChess](https://ciaochess.com/)
- [Chessvia](https://www.chessvia.ai/)
- [Outpost Chess](https://outpostchess.com/)
- [Chessalyz](https://apps.apple.com/us/app/chessalyz/id6808501870)
- [Chess Ultra on Steam](https://store.steampowered.com/app/518060/Chess_Ultra/)
- [Chess games on Steam](https://www.wasdland.com/games/chess/)

### Player forums and reviews

- [Lichess: more offline bots](https://lichess.org/forum/lichess-feedback/will-lichess-add-more-bots-to-play-offline)
- [Lichess: new offline bots](https://lichess.org/forum/lichess-feedback/what-about-new-offline-bots)
- [Lichess: offline bots in the Android app](https://lichess.org/forum/lichess-feedback/offline-bots-in-the-android-app-beta)
- [Lichess: personality bots](https://lichess.org/forum/lichess-feedback/personality-bots)
- [TalkChess: weakening an engine](https://www.talkchess.com/forum3/viewtopic.php?t=55011)
- [Trustpilot: Chess.com reviews](https://ie.trustpilot.com/review/chess.com)
- [Hacker News comment on AI that teaches](https://news.ycombinator.com/item?id=7828430)
