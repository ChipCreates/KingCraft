// Curated finite set of 8 iconic historical games (public-domain historical game scores;
// original plain-language notes CC BY-SA 4.0 for KingCraft).

import { Color, makeMove, Move, parseSan, Position, startPosition } from './core';

export interface HistoricGame {
  id: string;
  title: string;
  year: number;
  location: string;
  white: string;
  black: string;
  opening: string;
  result: '1-0' | '0-1' | '1/2-1/2';
  featuredSide: Color;
  summary: string;
  /** Turning-point ply (1-based) highlighted for "Play From Critical Moment". */
  criticalPly: number;
  /** Original plain-language notes keyed by 1-based ply number. */
  notes: Record<number, string>;
  /** Exact SAN move list verified against chess-core. */
  moves: string[];
}

export interface ReplayedHistoricPly {
  ply: number; // 1-based
  san: string;
  move: Move;
  positionAfter: Position;
  note?: string;
}

export const HISTORIC_GAMES: HistoricGame[] = [
  {
    id: 'opera-1858',
    title: 'The Opera Game',
    year: 1858,
    location: 'Paris Opera House',
    white: 'Paul Morphy',
    black: 'Duke Karl & Count Isouard',
    opening: 'Philidor Defense',
    result: '1-0',
    featuredSide: 'w',
    summary:
      'The clearest model of rapid development, open files, and sacrificing material to drag every piece into the attack.',
    criticalPly: 19,
    notes: {
      1: 'Morphy opens with the king pawn, aiming for rapid piece activity.',
      19: '10.Nxb5! Morphy sacrifices a knight to rip open the diagonal and keep Black’s king stuck in the center.',
      23: '12.O-O-O! Castling queenside brings the rook straight onto the open d-file with tempo.',
      25: '13.Rxd7! Eliminating the defender so the second rook can immediately join the pin.',
      31: '16.Qb8+!! The famous queen sacrifice deflecting Black’s last defender off the d8 square.',
      33: '17.Rd8# Clean back-rank checkmate supported by the bishop on b5.',
    },
    moves: [
      'e4', 'e5', 'Nf3', 'd6', 'd4', 'Bg4', 'dxe5', 'Bxf3', 'Qxf3', 'dxe5',
      'Bc4', 'Nf6', 'Qb3', 'Qe7', 'Nc3', 'c6', 'Bg5', 'b5', 'Nxb5', 'cxb5',
      'Bxb5+', 'Nbd7', 'O-O-O', 'Rd8', 'Rxd7', 'Rxd7', 'Rd1', 'Qe6', 'Bxd7+', 'Nxd7',
      'Qb8+', 'Nxb8', 'Rd8#',
    ],
  },
  {
    id: 'immortal-1851',
    title: 'The Immortal Game',
    year: 1851,
    location: 'London',
    white: 'Adolf Anderssen',
    black: 'Lionel Kieseritzky',
    opening: "King's Gambit Accepted",
    result: '1-0',
    featuredSide: 'w',
    summary:
      'Anderssen gives away a bishop, both rooks, and his queen so three minor pieces deliver mate in the middle of the board.',
    criticalPly: 35,
    notes: {
      21: '11.Rg1! Leaving the knight to step aside while inviting Black’s queen deeper into danger.',
      35: '18.Bd6!! Anderssen offers BOTH rooks to keep the queen away from the kingside defense.',
      37: '19.e5! Cutting off Black’s queen from defending g7.',
      43: '22.Qf6+!! The crowning queen sacrifice, forcing the knight away from e7.',
      45: '23.Be7# Checkmate with only two knights and a bishop remaining.',
    },
    moves: [
      'e4', 'e5', 'f4', 'exf4', 'Bc4', 'Qh4+', 'Kf1', 'b5', 'Bxb5', 'Nf6',
      'Nf3', 'Qh6', 'd3', 'Nh5', 'Nh4', 'Qg5', 'Nf5', 'c6', 'g4', 'Nf6',
      'Rg1', 'cxb5', 'h4', 'Qg6', 'h5', 'Qg5', 'Qf3', 'Ng8', 'Bxf4', 'Qf6',
      'Nc3', 'Bc5', 'Nd5', 'Qxb2', 'Bd6', 'Bxg1', 'e5', 'Qxa1+', 'Ke2', 'Na6',
      'Nxg7+', 'Kd8', 'Qf6+', 'Nxf6', 'Be7#',
    ],
  },
  {
    id: 'evergreen-1852',
    title: 'The Evergreen Game',
    year: 1852,
    location: 'Berlin',
    white: 'Adolf Anderssen',
    black: 'Jean Dufresne',
    opening: 'Evans Gambit',
    result: '1-0',
    featuredSide: 'w',
    summary:
      'A textbook lesson in ignoring a mate threat with a quiet pin (19.Rad1!) before unleashing a forced four-move mating combination.',
    criticalPly: 37,
    notes: {
      37: '19.Rad1!! Quietly pinning the d7-knight while Black threatens Qxf3 and Qxg2#.',
      39: '20.Rxe7+! Ripping away the defender of the d7 square.',
      41: '21.Qxd7+!! Sacrificing the queen to drag the Black king into a double check.',
      43: '22.Bf5+ Double check! Black’s king has to move.',
      47: '24.Bxd7# Neat checkmate on the exposed dark squares.',
    },
    moves: [
      'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4', 'Bxb4', 'c3', 'Ba5',
      'd4', 'exd4', 'O-O', 'd3', 'Qb3', 'Qf6', 'e5', 'Qg6', 'Re1', 'Nge7',
      'Ba3', 'b5', 'Qxb5', 'Rb8', 'Qa4', 'Bb6', 'Nbd2', 'Bb7', 'Ne4', 'Qf5',
      'Bxd3', 'Qh5', 'Nf6+', 'gxf6', 'exf6', 'Rg8', 'Rad1', 'Qxf3', 'Rxe7+', 'Nxe7',
      'Qxd7+', 'Kxd7', 'Bf5+', 'Ke8', 'Bd7+', 'Kf8', 'Bxe7#',
    ],
  },
  {
    id: 'lasker-bauer-1889',
    title: 'Double Bishop Sacrifice',
    year: 1889,
    location: 'Amsterdam',
    white: 'Emanuel Lasker',
    black: 'Johann Hermann Bauer',
    opening: "Bird's Opening",
    result: '1-0',
    featuredSide: 'w',
    summary:
      'The blueprint for the classic double-bishop sacrifice that demolishes a castled king’s pawn shield in two moves.',
    criticalPly: 29,
    notes: {
      29: '15.Bxh7+! First bishop sacrifice opens the h-file for the queen.',
      33: '17.Bxg7!! The second bishop removes the last shield pawn in front of the king.',
      35: '18.Qg4+ Winning the rook on f6 after the forced king retreat.',
      43: '22.Qd7 White emerges a full bishop ahead and Black resigned.',
    },
    moves: [
      'f4', 'd5', 'e3', 'Nf6', 'b3', 'e6', 'Bb2', 'Be7', 'Bd3', 'b6',
      'Nc3', 'Bb7', 'Nf3', 'Nbd7', 'O-O', 'O-O', 'Ne2', 'c5', 'Ng3', 'Qc7',
      'Ne5', 'Nxe5', 'Bxe5', 'Qc6', 'Qe2', 'a6', 'Nh5', 'Nxh5', 'Bxh7+', 'Kxh7',
      'Qxh5+', 'Kg8', 'Bxg7', 'Kxg7', 'Qg4+', 'Kh7', 'Rf3', 'e5', 'Rh3+', 'Qh6',
      'Rxh6+', 'Kxh6', 'Qd7',
    ],
  },
  {
    id: 'steinitz-bardeleben-1895',
    title: 'The Hastings Rook Rampage',
    year: 1895,
    location: 'Hastings',
    white: 'Wilhelm Steinitz',
    black: 'Curt von Bardeleben',
    opening: 'Giuoco Piano',
    result: '1-0',
    featuredSide: 'w',
    summary:
      'Every White piece stands en prise, yet Steinitz’s untouchable rook chases Black’s king across the 7th rank.',
    criticalPly: 43,
    notes: {
      43: '22.Rxe7+!! Leaving the queen, rook, and c-file mate threats all hanging at once.',
      45: '23.Rf7+! Black still cannot take the rook because of back-rank mate after Qe6+.',
      47: '24.Rg7+! A third consecutive untouchable rook check.',
      49: '25.Rxh7+! Clearing the seventh rank; von Bardeleben walked out of the hall facing forced mate.',
    },
    moves: [
      'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd4', 'exd4',
      'cxd4', 'Bb4+', 'Nc3', 'd5', 'exd5', 'Nxd5', 'O-O', 'Be6', 'Bg5', 'Be7',
      'Bxd5', 'Bxd5', 'Nxd5', 'Qxd5', 'Bxe7', 'Nxe7', 'Re1', 'f6', 'Qe2', 'Qd7',
      'Rac1', 'c6', 'd5', 'cxd5', 'Nd4', 'Kf7', 'Ne6', 'Rhc8', 'Qg4', 'g6',
      'Ng5+', 'Ke8', 'Rxe7+', 'Kf8', 'Rf7+', 'Kg8', 'Rg7+', 'Kh8', 'Rxh7+',
    ],
  },
  {
    id: 'reti-tartakower-1910',
    title: 'Vienna Miniature',
    year: 1910,
    location: 'Vienna',
    white: 'Richard Réti',
    black: 'Savielly Tartakower',
    opening: 'Caro-Kann Defense',
    result: '1-0',
    featuredSide: 'w',
    summary:
      'An 11-move tactical miniature proving the lethal geometry of a double check on the open d-file.',
    criticalPly: 17,
    notes: {
      15: '8.O-O-O! Inviting Black to capture the e5 knight while lining up the rook on d1.',
      17: '9.Qd8+!! Sacrificing the queen to pull the king onto the d-file for a lethal double check.',
      19: '10.Bg5+ Double check from both rook and bishop.',
      21: '11.Bd8# Instant double-checkmate on move 11.',
    },
    moves: [
      'e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Qd3', 'e5',
      'dxe5', 'Qa5+', 'Bd2', 'Qxe5', 'O-O-O', 'Nxe4', 'Qd8+', 'Kxd8', 'Bg5+', 'Kc7',
      'Bd8#',
    ],
  },
  {
    id: 'peruvian-immortal-1934',
    title: 'The Peruvian Immortal',
    year: 1934,
    location: 'Budapest',
    white: 'Esteban Canal',
    black: 'Amateur',
    opening: 'Scandinavian Defense',
    result: '1-0',
    featuredSide: 'w',
    summary:
      'In just 14 moves, White sacrifices both rooks and the queen to deliver classic crisscross Boden’s Mate.',
    criticalPly: 21,
    notes: {
      21: '11.axb4!! Ignoring the rook on a1 so the a-file and c6-diagonal open against the Black king.',
      25: '13.Qxc6+!! Sacrificing the queen right in front of the king to open the a6-c8 diagonal.',
      27: '14.Ba6# Boden’s Mate—two bishops slice across the king’s own pawns.',
    },
    moves: [
      'e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'd4', 'c6', 'Nf3', 'Bg4',
      'Bf4', 'e6', 'h3', 'Bxf3', 'Qxf3', 'Bb4', 'Be2', 'Nd7', 'a3', 'O-O-O',
      'axb4', 'Qxa1+', 'Kd2', 'Qxh1', 'Qxc6+', 'bxc6', 'Ba6#',
    ],
  },
  {
    id: 'game-of-the-century-1956',
    title: 'The Game of the Century',
    year: 1956,
    location: 'New York',
    white: 'Donald Byrne',
    black: 'Bobby Fischer',
    opening: 'Grünfeld Defense',
    result: '0-1',
    featuredSide: 'b',
    summary:
      'Thirteen-year-old Bobby Fischer sacrifices his queen on move 17 to launch a windmill attack and hunt White’s king to checkmate.',
    criticalPly: 34,
    notes: {
      22: '11...Na4!! Fischer sacrifices a knight to disrupt White’s center and delay castling.',
      34: '17...Be6!! Leaving the queen on b6 completely en prise to unleash a devastating tactical storm.',
      36: '18...Bxc4+ The windmill begins—every discovered check sweeps White’s pieces off the board.',
      50: '25...Qb6 With rook, two bishops, and pawn coordination against the queen, Fischer converts cleanly.',
      82: '41...Rc2# Checkmate in the corner.',
    },
    moves: [
      'Nf3', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'd4', 'O-O', 'Bf4', 'd5',
      'Qb3', 'dxc4', 'Qxc4', 'c6', 'e4', 'Nbd7', 'Rd1', 'Nb6', 'Qc5', 'Bg4',
      'Bg5', 'Na4', 'Qa3', 'Nxc3', 'bxc3', 'Nxe4', 'Bxe7', 'Qb6', 'Bc4', 'Nxc3',
      'Bc5', 'Rfe8+', 'Kf1', 'Be6', 'Bxb6', 'Bxc4+', 'Kg1', 'Ne2+', 'Kf1', 'Nxd4+',
      'Kg1', 'Ne2+', 'Kf1', 'Nc3+', 'Kg1', 'axb6', 'Qb4', 'Ra4', 'Qxb6', 'Nxd1',
      'h3', 'Rxa2', 'Kh2', 'Nxf2', 'Re1', 'Rxe1', 'Qd8+', 'Bf8', 'Nxe1', 'Bd5',
      'Nf3', 'Ne4', 'Qb8', 'b5', 'h4', 'h5', 'Ne5', 'Kg7', 'Kg1', 'Bc5+',
      'Kf1', 'Ng3+', 'Ke1', 'Bb4+', 'Kd1', 'Bb3+', 'Kc1', 'Ne2+', 'Kb1', 'Nc3+',
      'Kc1', 'Rc2#',
    ],
  },
];

export function replayHistoricGame(game: HistoricGame): {
  initialPosition: Position;
  plies: ReplayedHistoricPly[];
  valid: boolean;
  error?: string;
} {
  const initialPosition = startPosition();
  let cur = initialPosition;
  const plies: ReplayedHistoricPly[] = [];

  for (let i = 0; i < game.moves.length; i++) {
    const san = game.moves[i];
    const mv = parseSan(cur, san);
    if (!mv) {
      return {
        initialPosition,
        plies,
        valid: false,
        error: `Illegal SAN '${san}' at ply ${i + 1} of '${game.id}'`,
      };
    }
    cur = makeMove(cur, mv);
    plies.push({
      ply: i + 1,
      san,
      move: mv,
      positionAfter: cur,
      note: game.notes[i + 1],
    });
  }

  return { initialPosition, plies, valid: true };
}

export function formatHistoricPgn(game: HistoricGame): string {
  const header = [
    `[Event "${game.title}"]`,
    `[Site "${game.location}"]`,
    `[Date "${game.year}.??.??"]`,
    `[White "${game.white}"]`,
    `[Black "${game.black}"]`,
    `[Opening "${game.opening}"]`,
    `[Result "${game.result}"]`,
  ].join('\n');

  const moves = game.moves
    .map((san, idx) => (idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ${san}` : san))
    .join(' ');

  return `${header}\n\n${moves} ${game.result}\n`;
}
