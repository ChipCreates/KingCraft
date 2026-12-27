# Rules Specification (`rules.md`)

Pinned to the **FIDE Laws of Chess** for `sovereign-chess` (`chess-core`). All move generation, legality checks, and game-end conditions must conform to this document.

## 1. Board & Pieces
- Standard 8x8 board (files `a`–`h`, ranks `1`–`8`), White moves first.
- Pieces: King, Queen, Rook, Bishop, Knight, Pawn.
- Internal representation: bitboards with incremental Zobrist hashing.

## 2. State Representation
Game state is an immutable/copyable value containing:
- Piece placement (bitboards for each color and piece type)
- Side to move (`White` or `Black`)
- Castling rights (`K`, `Q`, `k`, `q`)
- En passant target square (if the previous move was a two-square pawn advance)
- Halfmove clock (plies since the last pawn move or capture)
- Fullmove number (starts at 1, increments after Black's move)
- Repetition history (Zobrist hashes since the last irreversible move)

## 3. Legal Moves
- **Pawns:** Single push, double push from starting rank, diagonal captures, en passant (only immediately after an adjacent two-square opponent pawn advance), and promotion on the 8th/1st rank to Queen, Rook, Bishop, or Knight.
- **Knights, Bishops, Rooks, Queens:** Standard movement; sliding pieces cannot jump over intervening pieces.
- **King:** One square in any direction into an unattacked square.
- **Castling:** Allowed only if neither the king nor the chosen rook has moved, all squares between them are empty, and the king is not currently in check, does not pass through an attacked square, and does not land on an attacked square.
- **Check & Pins:** No move is legal if it leaves the moving side's king in check. En passant horizontal pin edge case must be verified.

## 4. Game End Conditions
- **Checkmate:** Side to move is in check and has zero legal moves.
- **Stalemate:** Side to move is not in check and has zero legal moves (draw).
- **50-move rule:** Halfmove clock reaches 100 (draw).
- **Threefold repetition:** The same position (placement, side to move, castling rights, en passant availability) occurs three times (draw).
- **Insufficient material:** Dead positions (e.g., K vs K, K+B vs K, K+N vs K, K+B vs K+B on same-colored squares).

## 5. Perft Verification Targets
`chess-core` must pass the following exact node counts:
- **Start position** (`rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1`) — depths 1–5: `20`, `400`, `8,902`, `197,281`, `4,865,609`
- **Kiwipete** (`r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1`) — depths 1–4: `48`, `2,039`, `97,862`, `4,085,603`
- **Position 3** (`8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1`) — depths 1–5: `14`, `191`, `2,812`, `43,238`, `674,624`
- **Position 4** (`r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1`) — depths 1–4: `6`, `264`, `9,467`, `422,333`
- **Position 5** (`rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8`) — depths 1–4: `44`, `1,486`, `62,379`, `2,103,487`
