// Curated set of 80 iconic historical master games (1750–2023, public-domain game scores;
// original plain-language commentary CC BY-SA 4.0 for KingCraft).

import { Color, makeMove, Move, parseSan, Position, startPosition } from './core';
import { HISTORIC_GAMES_EXTENDED } from './historicGamesExtended';
import { HISTORIC_GAMES_MORE } from './historicGamesMore';

export type HistoricGameTag = 'tactical' | 'positional' | 'endgame';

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
  tags: HistoricGameTag[];
  summary: string;
  /** Historical context and why this game is celebrated in chess history. */
  significance: string;
  /** Concrete principles, motifs, and habits the player can expect to learn. */
  whatYouWillLearn: string;
  /** Turning-point ply (1-based) highlighted for "Jump to Critical Moment" and Guess Move. */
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

const CORE_HISTORIC_GAMES: HistoricGame[] = [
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
    tags: ['tactical'],
    summary:
      'The clearest model of rapid development, open files, and sacrificing material to drag every piece into the attack.',
    significance:
      'Played casually in a private box at the Paris Opera House during a performance of The Barber of Seville, Paul Morphy defeated two consulting noblemen in 17 effortless moves, creating the single most taught chess game in history.',
    whatYouWillLearn:
      'How to punish slow opening development by castling with tempo, opening files toward an uncastled king, exploiting pins along the d-file, and using deflection sacrifices to force back-rank checkmate.',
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
    tags: ['tactical'],
    summary:
      'Anderssen gives away a bishop, both rooks, and his queen so three minor pieces deliver mate in the middle of the board.',
    significance:
      'Played during a break at London 1851 — the first international chess tournament — this dazzling King’s Gambit became the defining emblem of the Romantic Era, when fearless attack mattered far more than counting material.',
    whatYouWillLearn:
      'Why piece activity and time outweigh raw material when an enemy king is trapped in the center, how to punish greedy queen raids, and how three coordinated minor pieces can weave a mating net.',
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
    tags: ['tactical'],
    summary:
      'A textbook lesson in ignoring a mate threat with a quiet pin (19.Rad1!) before unleashing a forced four-move mating combination.',
    significance:
      'Dubbed "Evergreen" by Wilhelm Steinitz to signify its timeless beauty, Anderssen’s Berlin victory showcased that even in wild tactical chaos, a single quiet preparatory move can be deadlier than any check.',
    whatYouWillLearn:
      'How to spot quiet counter-pinning moves under extreme pressure, use the power of a double check to strip a king of defenders, and calculate forcing checkmate sequences cleanly.',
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
    tags: ['tactical'],
    summary:
      'The blueprint for the classic double-bishop sacrifice that demolishes a castled king’s pawn shield in two moves.',
    significance:
      'Played by 20-year-old future World Champion Emanuel Lasker at Amsterdam 1889, this game introduced the iconic double-bishop sacrifice (Bxh7+ followed by Bxg7) into the universal tactical vocabulary of chess.',
    whatYouWillLearn:
      'The exact conditions required to sacrifice both bishops against a castled king, how to bring a rook lift (Rf3–Rh3) into a kingside storm, and how to spot when an attack converts into winning material.',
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
    tags: ['tactical'],
    summary:
      'Every White piece stands en prise, yet Steinitz’s untouchable rook chases Black’s king across the 7th rank.',
    significance:
      'Won at the legendary Hastings 1895 super-tournament by the first official World Champion, this brilliancy prize winner became famous both for its 10-move forced mating net and for von Bardeleben walking out rather than resigning.',
    whatYouWillLearn:
      'How to dominate open central files and the 7th rank, use back-rank mate threats to make your attacking pieces "untouchable," and stay fearless when multiple pieces hang simultaneously.',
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
    id: 'rubinstein-immortal-1907',
    title: "Rubinstein's Immortal",
    year: 1907,
    location: 'Łódź',
    white: 'Georg Rotlewi',
    black: 'Akiba Rubinstein',
    opening: 'Tarrasch Defense',
    result: '0-1',
    featuredSide: 'b',
    tags: ['tactical'],
    summary:
      'Rubinstein sacrifices both his queen and rook so two bishops and a rook deliver unstoppable geometry against the White king.',
    significance:
      'Widely praised as one of the greatest combinations ever played with the Black pieces, Akiba Rubinstein’s triumph in Łódź demonstrated how harmonious positional buildup naturally erupts into breathtaking tactics.',
    whatYouWillLearn:
      'How to aim both bishops down parallel diagonals at the enemy king, spot deflection and clearance sacrifices (22...Rxc3!! and 23...Rd2!!), and punish a weakened kingside pawn push.',
    criticalPly: 44,
    notes: {
      40: '20...Ng4! Threatening Qxh2# while lining up the long diagonals.',
      44: '22...Rxc3!! Leaving the queen on h4 completely en prise to tear open the a8-h1 diagonal.',
      46: '23...Rd2!! A second stunning sacrifice—if Qxd2, Bxe4+ mates immediately.',
      50: '25...Rh3! The quiet killer threatening Qxh2#; White resigned.',
    },
    moves: [
      'd4', 'd5', 'Nf3', 'e6', 'e3', 'c5', 'c4', 'Nc6', 'Nc3', 'Nf6',
      'dxc5', 'Bxc5', 'a3', 'a6', 'b4', 'Bd6', 'Bb2', 'O-O', 'Qd2', 'Qe7',
      'Bd3', 'dxc4', 'Bxc4', 'b5', 'Bd3', 'Rd8', 'Qe2', 'Bb7', 'O-O', 'Ne5',
      'Nxe5', 'Bxe5', 'f4', 'Bc7', 'e4', 'Rac8', 'e5', 'Bb6+', 'Kh1', 'Ng4',
      'Be4', 'Qh4', 'g3', 'Rxc3', 'gxh4', 'Rd2', 'Qxd2', 'Bxe4+', 'Qg2', 'Rh3',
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
    tags: ['tactical'],
    summary:
      'An 11-move tactical miniature proving the lethal geometry of a double check on the open d-file.',
    significance:
      'Played in a Viennese café between two pioneers of hypermodern chess, Richard Réti’s 11-move knockout became the classic cautionary tale against grabbing pawns while neglecting king safety.',
    whatYouWillLearn:
      'Why double check is the strongest tactical weapon in chess (forcing the king to move), how queenside castling turns the d-file into a weapon, and how queen sacrifices set up mating diagonals.',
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
    id: 'capablanca-tartakower-1924',
    title: 'Endgame Mastery in New York',
    year: 1924,
    location: 'New York',
    white: 'José Raúl Capablanca',
    black: 'Savielly Tartakower',
    opening: 'Dutch Defense',
    result: '1-0',
    featuredSide: 'w',
    tags: ['endgame', 'positional'],
    summary:
      'Capablanca casually sacrifices two pawns in a rook endgame so his king marches to f6 to build an unstoppable mating net.',
    significance:
      'Played at the historic New York 1924 tournament, World Champion José Raúl Capablanca delivered the ultimate clinic on rook endgames, proving that an active king can outweigh multiple pawns.',
    whatYouWillLearn:
      'Why king activity is the #1 rule of rook endgames, when to sacrifice pawns to seize the 7th rank and march your king forward, and how to convert a passed pawn calmly without giving counterplay.',
    criticalPly: 69,
    notes: {
      57: '29.Rh1! Seizing the newly opened h-file for an immediate invasion to the 7th rank.',
      69: '35.Kg3!! Ignoring the c3-pawn completely—Capablanca treats king activity as worth two pawns!',
      73: '37.g6! Fixing the mating net while Black’s rook chases harmless pawns.',
      77: '39.Kf6! White’s king arrives on the decisive square, forcing mate or promotion.',
    },
    moves: [
      'd4', 'f5', 'Nf3', 'e6', 'c4', 'Nf6', 'Bg5', 'Be7', 'Nc3', 'O-O',
      'e3', 'b6', 'Bd3', 'Bb7', 'O-O', 'Qe8', 'Qe2', 'Ne4', 'Bxe7', 'Nxc3',
      'bxc3', 'Qxe7', 'a4', 'Bxf3', 'Qxf3', 'Nc6', 'Rfb1', 'Rae8', 'Qh3', 'Rf6',
      'f4', 'Na5', 'Qf3', 'd6', 'Re1', 'Qd7', 'e4', 'fxe4', 'Qxe4', 'g6',
      'g3', 'Kf8', 'Kg2', 'Rf7', 'h4', 'd5', 'cxd5', 'exd5', 'Qxe8+', 'Qxe8',
      'Rxe8+', 'Kxe8', 'h5', 'Rf6', 'hxg6', 'hxg6', 'Rh1', 'Kf8', 'Rh7', 'Rc6',
      'g4', 'Nc4', 'g5', 'Ne3+', 'Kf3', 'Nf5', 'Bxf5', 'gxf5', 'Kg3', 'Rxc3+',
      'Kh4', 'Rf3', 'g6', 'Rxf4+', 'Kg5', 'Re4', 'Kf6', 'Kg8', 'Rg7+', 'Kh8',
      'Rxc7', 'Re8', 'Kxf5', 'Re4', 'Kf6', 'Rf4+', 'Ke5', 'Rg4', 'g7+', 'Kg8',
      'Rxa7', 'Rg1', 'Kxd5', 'Rc1', 'Kd6', 'Rc2', 'd5', 'Rc1', 'Rc7', 'Ra1',
      'Kc6', 'Rxa4', 'd6',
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
    tags: ['tactical'],
    summary:
      'In just 14 moves, White sacrifices both rooks and the queen to deliver classic crisscross Boden’s Mate.',
    significance:
      'Played by Peruvian master Esteban Canal during a simultaneous exhibition in Budapest, this 14-move gem earned the title "Peruvian Immortal" for sacrificing both rooks and the queen in rapid succession.',
    whatYouWillLearn:
      'How to recognize Boden’s Mate (two crisscrossing bishops slicing across a queenside-castled king), and why leaving your own rooks undefended is justified when checkmate is forced.',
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
    id: 'botvinnik-capablanca-1938',
    title: 'AVRO Positional Masterpiece',
    year: 1938,
    location: 'Rotterdam (AVRO)',
    white: 'Mikhail Botvinnik',
    black: 'José Raúl Capablanca',
    opening: 'Nimzo-Indian Defense',
    result: '1-0',
    featuredSide: 'w',
    tags: ['positional', 'tactical'],
    summary:
      'Botvinnik builds a central pawn roller against Capablanca and crowns it with the unforgettable deflection 30.Ba3!! and 31.Nh5+!!.',
    significance:
      'Played at the elite 1938 AVRO tournament featuring the world’s top eight players, Mikhail Botvinnik’s victory over former champion Capablanca announced the arrival of the modern Soviet strategic school.',
    whatYouWillLearn:
      'How to construct an unstoppable central pawn roller (e3–e4–e5 and f3–f4–f5) in the Nimzo-Indian, ignore a queenside flank attack, and calculate a long-range deflection sacrifice to promote a passed pawn.',
    criticalPly: 59,
    notes: {
      37: '19.e4! Unleashing the central pawn roller while Black’s knight sits sidelined on b3.',
      59: '30.Ba3!! A bolt from the blue—deflecting Black’s queen away from defending the e-pawn and kingside.',
      61: '31.Nh5+!! Sacrificing the knight to clear the g5-square for the queen with decisive force.',
      67: '34.e7! The passed e-pawn is untouchable; Black runs out of checks after 41.Kh5.',
    },
    moves: [
      'd4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3', 'd5', 'a3', 'Bxc3+',
      'bxc3', 'c5', 'cxd5', 'exd5', 'Bd3', 'O-O', 'Ne2', 'b6', 'O-O', 'Ba6',
      'Bxa6', 'Nxa6', 'Bb2', 'Qd7', 'a4', 'Rfe8', 'Qd3', 'c4', 'Qc2', 'Nb8',
      'Rae1', 'Nc6', 'Ng3', 'Na5', 'f3', 'Nb3', 'e4', 'Qxa4', 'e5', 'Nd7',
      'Qf2', 'g6', 'f4', 'f5', 'exf6', 'Nxf6', 'f5', 'Rxe1', 'Rxe1', 'Re8',
      'Re6', 'Rxe6', 'fxe6', 'Kg7', 'Qf4', 'Qe8', 'Qe5', 'Qe7', 'Ba3', 'Qxa3',
      'Nh5+', 'gxh5', 'Qg5+', 'Kf8', 'Qxf6+', 'Kg8', 'e7', 'Qc1+', 'Kf2', 'Qc2+',
      'Kg3', 'Qd3+', 'Kh4', 'Qe4+', 'Kxh5', 'Qe2+', 'Kh4', 'Qe4+', 'g4', 'Qe1+',
      'Kh5',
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
    tags: ['tactical'],
    summary:
      'Thirteen-year-old Bobby Fischer sacrifices his queen on move 17 to launch a windmill attack and hunt White’s king to checkmate.',
    significance:
      'At the 1956 Rosenwald Memorial in New York, a 13-year-old Bobby Fischer stunned leading US master Donald Byrne with an audacious queen sacrifice, earning the eternal title "The Game of the Century."',
    whatYouWillLearn:
      'How to punish an opponent who moves the same piece repeatedly in the opening, trigger a devastating windmill discovered-check sequence, and coordinate minor pieces and rooks to outplay a lone queen.',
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
  {
    id: 'tal-larsen-1965',
    title: 'The Tal Sacrifice',
    year: 1965,
    location: 'Bled (Candidates Semi-Final)',
    white: 'Mikhail Tal',
    black: 'Bent Larsen',
    opening: 'Sicilian Scheveningen',
    result: '1-0',
    featuredSide: 'w',
    tags: ['tactical'],
    summary:
      'In the decisive 10th game of their Candidates match, Mikhail Tal sacrifices a knight on d5 purely on intuition to open every line against Black’s king.',
    significance:
      'With the 1965 Candidates Semi-Final match tied 4.5–4.5, the "Magician from Riga" gambled everything on an intuitive knight sacrifice in the sudden-death finale, capturing the essence of dynamic attacking chess.',
    whatYouWillLearn:
      'How to evaluate speculative piece sacrifices based on open files and initiative rather than forced mates, keep pressure mounting with tempo moves, and steer practical chaos to your advantage.',
    criticalPly: 31,
    notes: {
      31: '16.Nd5!! Classic Mikhail Tal—sacrificing a full knight to blow open the e-file and drag Black into chaos.',
      39: '20.Bxf5! Returning nothing passively—Tal piles rook and queen onto the weakened kingside.',
      67: '34.Bc5! Deflecting Black’s queen from the back rank so Re8+ breaks through.',
      73: '37.Qf7 Black resigned facing unstoppable mate on g8.',
    },
    moves: [
      'e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'e6', 'Nc3', 'd6',
      'Be3', 'Nf6', 'f4', 'Be7', 'Qf3', 'O-O', 'O-O-O', 'Qc7', 'Ndb5', 'Qb8',
      'g4', 'a6', 'Nd4', 'Nxd4', 'Bxd4', 'b5', 'g5', 'Nd7', 'Bd3', 'b4',
      'Nd5', 'exd5', 'exd5', 'f5', 'Rde1', 'Rf7', 'h4', 'Bb7', 'Bxf5', 'Rxf5',
      'Rxe7', 'Ne5', 'Qe4', 'Qf8', 'fxe5', 'Rf4', 'Qe3', 'Rf3', 'Qe2', 'Qxe7',
      'Qxf3', 'dxe5', 'Re1', 'Rd8', 'Rxe5', 'Qd6', 'Qf4', 'Rf8', 'Qe4', 'b3',
      'axb3', 'Rf1+', 'Kd2', 'Qb4+', 'c3', 'Qd6', 'Bc5', 'Qxc5', 'Re8+', 'Rf8',
      'Qe6+', 'Kh8', 'Qf7',
    ],
  },
  {
    id: 'karpov-unzicker-1974',
    title: 'Prophylaxis on the a-File',
    year: 1974,
    location: 'Nice Olympiad',
    white: 'Anatoly Karpov',
    black: 'Wolfgang Unzicker',
    opening: 'Ruy Lopez (Closed)',
    result: '1-0',
    featuredSide: 'w',
    tags: ['positional'],
    summary:
      'Karpov’s iconic 24.Ba7!! seals Black’s rooks off the a-file forever, demonstrating pure strategic domination without a single early tactic.',
    significance:
      'Played at the 1974 Nice Olympiad on the eve of his World Championship reign, Anatoly Karpov’s quiet 24.Ba7!! became the gold standard of prophylactic strategy and positional squeezing.',
    whatYouWillLearn:
      'What prophylaxis looks like in practice — anticipating and neutralizing your opponent’s counterplay before it starts — plus the "principle of two weaknesses" to break a cramped defense.',
    criticalPly: 47,
    notes: {
      47: '24.Ba7!! One of the most celebrated positional moves in chess history—corking the a-file so White doubles rooks without opposition.',
      59: '30.f4! With Black’s pieces paralyzed on the queenside, Karpov calmly opens a second front on the kingside.',
      69: '35.Bh5! Trading off Black’s key defender of the dark squares around g8.',
      87: '44.Nh5 White’s pieces swarm the Black king; Unzicker resigned.',
    },
    moves: [
      'e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7',
      'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3', 'Na5', 'Bc2', 'c5',
      'd4', 'Qc7', 'Nbd2', 'Nc6', 'd5', 'Nd8', 'a4', 'Rb8', 'axb5', 'axb5',
      'b4', 'Nb7', 'Nf1', 'Bd7', 'Be3', 'Ra8', 'Qd2', 'Rfc8', 'Bd3', 'g6',
      'Ng3', 'Bf8', 'Ra2', 'c4', 'Bb1', 'Qd8', 'Ba7', 'Ne8', 'Bc2', 'Nc7',
      'Rea1', 'Qe7', 'Bb1', 'Be8', 'Ne2', 'Nd8', 'Nh2', 'Bg7', 'f4', 'f6',
      'f5', 'g5', 'Bc2', 'Bf7', 'Ng3', 'Nb7', 'Bd1', 'h6', 'Bh5', 'Qe8',
      'Qd1', 'Nd8', 'Ra3', 'Kf8', 'R1a2', 'Kg8', 'Ng4', 'Kf8', 'Ne3', 'Kg8',
      'Bxf7+', 'Nxf7', 'Qh5', 'Nd8', 'Qg6', 'Kf8', 'Nh5',
    ],
  },
  {
    id: 'karpov-kasparov-1985-g16',
    title: 'The Octopus Knight',
    year: 1985,
    location: 'Moscow (World Championship G16)',
    white: 'Anatoly Karpov',
    black: 'Garry Kasparov',
    opening: 'Sicilian Taimanov',
    result: '0-1',
    featuredSide: 'b',
    tags: ['positional', 'tactical'],
    summary:
      'Kasparov sacrifices a pawn on move 8 to plant an immortal knight on d3, choking White’s entire army before breaking through tactically.',
    significance:
      'In Game 16 of the 1985 World Championship match in Moscow, Garry Kasparov unleashed prepared opening dynamism to outplay reigning champion Karpov on his own positional turf, swinging the title match.',
    whatYouWillLearn:
      'How an advanced outpost knight (the "Octopus" on d3) can paralyze an entire army, when to sacrifice a pawn for long-term piece activity, and how to turn positional domination into a winning tactic.',
    criticalPly: 32,
    notes: {
      16: '8...d5!! A bold gambit opening the center while White’s pieces are still uncoordinated.',
      32: '16...Nd3!! The legendary "Octopus Knight"—paralyzing White’s rooks, queen, and queenside development.',
      66: '33...Ne4! Launching the final tactical storm against White’s king.',
      80: '40...Re1+ Winning the queen or forcing mate; Karpov resigned.',
    },
    moves: [
      'e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'Nc6', 'Nb5', 'd6',
      'c4', 'Nf6', 'N1c3', 'a6', 'Na3', 'd5', 'cxd5', 'exd5', 'exd5', 'Nb4',
      'Be2', 'Bc5', 'O-O', 'O-O', 'Bf3', 'Bf5', 'Bg5', 'Re8', 'Qd2', 'b5',
      'Rad1', 'Nd3', 'Nab1', 'h6', 'Bh4', 'b4', 'Na4', 'Bd6', 'Bg3', 'Rc8',
      'b3', 'g5', 'Bxd6', 'Qxd6', 'g3', 'Nd7', 'Bg2', 'Qf6', 'a3', 'a5',
      'axb4', 'axb4', 'Qa2', 'Bg6', 'd6', 'g4', 'Qd2', 'Kg7', 'f3', 'Qxd6',
      'fxg4', 'Qd4+', 'Kh1', 'Nf6', 'Rf4', 'Ne4', 'Qxd3', 'Nf2+', 'Rxf2', 'Bxd3',
      'Rfd2', 'Qe3', 'Rxd3', 'Rc1', 'Nb2', 'Qf2', 'Nd2', 'Rxd1+', 'Nxd1', 'Re1+',
    ],
  },
  {
    id: 'short-timman-1991',
    title: 'The King Walk',
    year: 1991,
    location: 'Tilburg',
    white: 'Nigel Short',
    black: 'Jan Timman',
    opening: "Alekhine's Defense",
    result: '1-0',
    featuredSide: 'w',
    tags: ['positional', 'tactical'],
    summary:
      'With Black’s pieces completely tied down defending g7, Nigel Short walks his king straight up the board in the middlegame to deliver checkmate himself.',
    significance:
      'Played at the elite 1991 Tilburg tournament, Nigel Short’s fearless middlegame king march (Kh2–Kg3–Kf4–Kg5!) with queens still on the board became one of the most original attacking motifs ever played.',
    whatYouWillLearn:
      'How to recognize complete positional paralysis (zugzwang in the middlegame), control dark-square weaknesses around a fianchettoed king, and use your king as an attacking piece when the opponent has zero counterplay.',
    criticalPly: 61,
    notes: {
      57: '29.Qf6+ Kg8 White has total bind on the dark squares, yet needs one more attacker to mate on g7.',
      61: '31.Kh2!! The famous King Walk begins—Black is completely paralyzed and can only watch!',
      65: '33.Kf4! Marching right through the center of the board while queens and rooks remain.',
      67: '34.Kg5!! Threatening Kh6 and Qg7#; Timman resigned on the spot.',
    },
    moves: [
      'e4', 'Nf6', 'e5', 'Nd5', 'd4', 'd6', 'Nf3', 'g6', 'Bc4', 'Nb6',
      'Bb3', 'Bg7', 'Qe2', 'Nc6', 'O-O', 'O-O', 'h3', 'a5', 'a4', 'dxe5',
      'dxe5', 'Nd4', 'Nxd4', 'Qxd4', 'Re1', 'e6', 'Nd2', 'Nd5', 'Nf3', 'Qc5',
      'Qe4', 'Qb4', 'Bc4', 'Nb6', 'b3', 'Nxc4', 'bxc4', 'Re8', 'Rd1', 'Qc5',
      'Qh4', 'b6', 'Be3', 'Qc6', 'Bh6', 'Bh8', 'Rd8', 'Bb7', 'Rad1', 'Bg7',
      'R8d7', 'Rf8', 'Bxg7', 'Kxg7', 'R1d4', 'Rae8', 'Qf6+', 'Kg8', 'h4', 'h5',
      'Kh2', 'Rc8', 'Kg3', 'Rce8', 'Kf4', 'Bc8', 'Kg5',
    ],
  },
  {
    id: 'ivanchuk-yusupov-1991',
    title: 'Dark-Square Breakthrough',
    year: 1991,
    location: 'Brussels (Candidates Quarterfinal)',
    white: 'Vassily Ivanchuk',
    black: 'Artur Yusupov',
    opening: "King's Indian Attack",
    result: '0-1',
    featuredSide: 'b',
    tags: ['tactical'],
    summary:
      'Yusupov sacrifices two knights and allows White’s queen to raid his back rank, trusting a ferocious dark-square king hunt.',
    significance:
      'Played in the sudden-death rapid tiebreak of the 1991 Brussels Candidates Quarterfinal, Artur Yusupov’s fearless double-knight sacrifice against Vassily Ivanchuk won the award for Best Game in Chess Informant.',
    whatYouWillLearn:
      'How to commit fully to a kingside attack even while your queenside collapses, use a rook lift (Re6–Rg6) to multiply attacking threats, and find lethal quiet knight leaps inside the enemy king’s fortress.',
    criticalPly: 46,
    notes: {
      46: '23...Nxh4!! Ripping open the h-file so Black’s queen storms onto h4 and h2.',
      54: '27...Re6! Lifting the rook to g6 while ignoring the rook on a8.',
      66: '33...Nf2!! A jaw-dropping knight leap into the heart of White’s king shelter.',
      78: '39...Qg3! Threatening Qf2# and Qh2#; Ivanchuk resigned.',
    },
    moves: [
      'c4', 'e5', 'g3', 'd6', 'Bg2', 'g6', 'd4', 'Nd7', 'Nc3', 'Bg7',
      'Nf3', 'Ngf6', 'O-O', 'O-O', 'Qc2', 'Re8', 'Rd1', 'c6', 'b3', 'Qe7',
      'Ba3', 'e4', 'Ng5', 'e3', 'f4', 'Nf8', 'b4', 'Bf5', 'Qb3', 'h6',
      'Nf3', 'Ng4', 'b5', 'g5', 'bxc6', 'bxc6', 'Ne5', 'gxf4', 'Nxc6', 'Qg5',
      'Bxd6', 'Ng6', 'Nd5', 'Qh5', 'h4', 'Nxh4', 'gxh4', 'Qxh4', 'Nde7+', 'Kh8',
      'Nxf5', 'Qh2+', 'Kf1', 'Re6', 'Qb7', 'Rg6', 'Qxa8+', 'Kh7', 'Qg8+', 'Kxg8',
      'Nce7+', 'Kh7', 'Nxg6', 'fxg6', 'Nxg7', 'Nf2', 'Bxf4', 'Qxf4', 'Ne6', 'Qh2',
      'Rdb1', 'Nh3', 'Rb7+', 'Kh8', 'Rb8+', 'Qxb8', 'Bxh3', 'Qg3',
    ],
  },
  {
    id: 'kasparov-immortal-1999',
    title: "Kasparov's Immortal",
    year: 1999,
    location: 'Wijk aan Zee',
    white: 'Garry Kasparov',
    black: 'Veselin Topalov',
    opening: 'Pirc Defense',
    result: '1-0',
    featuredSide: 'w',
    tags: ['tactical'],
    summary:
      'Kasparov sacrifices both rooks to drag Topalov’s king from b8 all the way across the entire board to d1 in one of the deepest calculations ever played.',
    significance:
      'Played at Wijk aan Zee 1999 against future World Champion Veselin Topalov, Garry Kasparov’s 24.Rxd4!! initiated a 15-move king hunt across all eight ranks, widely hailed as the pinnacle of human tactical calculation.',
    whatYouWillLearn:
      'How to strip an enemy king of its pawn shield with exchange and rook sacrifices, keep a hunted king cut off with quiet geometric moves (28.Qc3! and 36.Bf1!), and calculate forcing lines step by step.',
    criticalPly: 47,
    notes: {
      47: '24.Rxd4!! The thunderbolt rook sacrifice that kicks off a 15-move king hunt across the board.',
      49: '25.Re7+! Offering the second rook on e7 to lure Black’s king out into the open.',
      55: '28.Qc3! Quietly keeping the king trapped on a4 while threatening b5 and Qa3.',
      71: '36.Bf1! The final quiet blow trapping Black’s king on the first rank.',
    },
    moves: [
      'e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'Be3', 'Bg7', 'Qd2', 'c6',
      'f3', 'b5', 'Nge2', 'Nbd7', 'Bh6', 'Bxh6', 'Qxh6', 'Bb7', 'a3', 'e5',
      'O-O-O', 'Qe7', 'Kb1', 'a6', 'Nc1', 'O-O-O', 'Nb3', 'exd4', 'Rxd4', 'c5',
      'Rd1', 'Nb6', 'g3', 'Kb8', 'Na5', 'Ba8', 'Bh3', 'd5', 'Qf4+', 'Ka7',
      'Rhe1', 'd4', 'Nd5', 'Nbxd5', 'exd5', 'Qd6', 'Rxd4', 'cxd4', 'Re7+', 'Kb6',
      'Qxd4+', 'Kxa5', 'b4+', 'Ka4', 'Qc3', 'Qxd5', 'Ra7', 'Bb7', 'Rxb7', 'Qc4',
      'Qxf6', 'Kxa3', 'Qxa6+', 'Kxb4', 'c3+', 'Kxc3', 'Qa1+', 'Kd2', 'Qb2+', 'Kd1',
      'Bf1', 'Rd2', 'Rd7', 'Rxd7', 'Bxc4', 'bxc4', 'Qxh8', 'Rd3', 'Qa8', 'c3',
      'Qa4+', 'Ke1', 'f4', 'f5', 'Kc1', 'Rd2', 'Qa7',
    ],
  },
  {
    id: 'polgar-kasparov-2002',
    title: 'Polgár Beats the World #1',
    year: 2002,
    location: 'Moscow (Russia vs. Rest of World)',
    white: 'Judit Polgár',
    black: 'Garry Kasparov',
    opening: 'Ruy Lopez (Berlin Endgame)',
    result: '1-0',
    featuredSide: 'w',
    tags: ['positional', 'endgame'],
    summary:
      'Judit Polgár outplays Garry Kasparov cleanly in the Berlin Endgame, seizing the open files and marching her king and rooks into Black’s camp.',
    significance:
      'At the 2002 Russia vs. Rest of the World match in Moscow, Judit Polgár became the first woman in history to defeat a reigning World #1 in a tournament game — beating Kasparov in his own specialty endgame.',
    whatYouWillLearn:
      'How to play queenless middlegames and double-rook endgames with clarity: seizing key outposts (Nf5), transforming minor-piece advantages into rook invasions, and coordinating two rooks on the 6th and 7th ranks.',
    criticalPly: 57,
    notes: {
      35: '18.Nf5! Seizing the key f5-outpost and forcing concessions around Black’s king.',
      57: '29.Bxd6! Transforming the advantage into a dominant double-rook endgame with total control of the e- and d-files.',
      61: '31.Rexd6+ Breaking straight onto the 6th rank with tempo.',
      83: '42.Rxg7 Both rooks feast on the 7th rank; Kasparov resigned.',
    },
    moves: [
      'e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6', 'O-O', 'Nxe4', 'd4', 'Nd6',
      'Bxc6', 'dxc6', 'dxe5', 'Nf5', 'Qxd8+', 'Kxd8', 'Nc3', 'h6', 'Rd1+', 'Ke8',
      'h3', 'Be7', 'Ne2', 'Nh4', 'Nxh4', 'Bxh4', 'Be3', 'Bf5', 'Nd4', 'Bh7',
      'g4', 'Be7', 'Kg2', 'h5', 'Nf5', 'Bf8', 'Kf3', 'Bg6', 'Rd2', 'hxg4+',
      'hxg4', 'Rh3+', 'Kg2', 'Rh7', 'Kg3', 'f6', 'Bf4', 'Bxf5', 'gxf5', 'fxe5',
      'Re1', 'Bd6', 'Bxe5', 'Kd7', 'c4', 'c5', 'Bxd6', 'cxd6', 'Re6', 'Rah8',
      'Rexd6+', 'Kc8', 'R2d5', 'Rh3+', 'Kg2', 'Rh2+', 'Kf3', 'R2h3+', 'Ke4', 'b6',
      'Rc6+', 'Kb8', 'Rd7', 'Rh2', 'Ke3', 'Rf8', 'Rcc7', 'Rxf5', 'Rb7+', 'Kc8',
      'Rdc7+', 'Kd8', 'Rxg7',
    ],
  },
  {
    id: 'carlsen-karjakin-2016',
    title: 'The Queen Sacrifice Finale',
    year: 2016,
    location: 'New York (World Championship Tiebreak)',
    white: 'Magnus Carlsen',
    black: 'Sergey Karjakin',
    opening: 'Sicilian Defense',
    result: '1-0',
    featuredSide: 'w',
    tags: ['endgame', 'tactical'],
    summary:
      'On his 26th birthday, Magnus Carlsen defends his World Championship title with the unforgettable finishing blow 50.Qh6+!!.',
    significance:
      'In the final rapid tiebreak game of the 2016 World Championship in New York — played on his 26th birthday — Magnus Carlsen clinched the world title with a dramatic queen sacrifice mate-in-two.',
    whatYouWillLearn:
      'How to apply patient, relentless endgame pressure until the defender cracks, centralize heavy pieces to limit counterplay, and stay alert for sudden back-rank and corner mating patterns.',
    criticalPly: 99,
    notes: {
      85: '43.Rd5! Centralizing the rook and keeping constant pressure against f4 and Black’s king.',
      97: '49.Rc8+! Driving Black’s king into the corner before the final blow.',
      99: '50.Qh6+!! Instant resignation—50...gxh6 allows 51.Rxf7# and 50...Kxh6 allows 51.Rh8#.',
    },
    moves: [
      'e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'f3', 'e5',
      'Nb3', 'Be7', 'c4', 'a5', 'Be3', 'a4', 'Nc1', 'O-O', 'Nc3', 'Qa5',
      'Qd2', 'Na6', 'Be2', 'Nc5', 'O-O', 'Bd7', 'Rb1', 'Rfc8', 'b4', 'axb3',
      'axb3', 'Qd8', 'Nd3', 'Ne6', 'Nb4', 'Bc6', 'Rfd1', 'h5', 'Bf1', 'h4',
      'Qf2', 'Nd7', 'g3', 'Ra3', 'Bh3', 'Rca8', 'Nc2', 'R3a6', 'Nb4', 'Ra5',
      'Nc2', 'b6', 'Rd2', 'Qc7', 'Rbd1', 'Bf8', 'gxh4', 'Nf4', 'Bxf4', 'exf4',
      'Bxd7', 'Qxd7', 'Nb4', 'Ra3', 'Nxc6', 'Qxc6', 'Nb5', 'Rxb3', 'Nd4', 'Qxc4',
      'Nxb3', 'Qxb3', 'Qe2', 'Be7', 'Kg2', 'Qe6', 'h5', 'Ra3', 'Rd3', 'Ra2',
      'R3d2', 'Ra3', 'Rd3', 'Ra7', 'Rd5', 'Rc7', 'Qd2', 'Qf6', 'Rf5', 'Qh4',
      'Rc1', 'Ra7', 'Qxf4', 'Ra2+', 'Kh1', 'Qf2', 'Rc8+', 'Kh7', 'Qh6+',
    ],
  },
  {
    id: 'ding-immortal-2017',
    title: "Ding Liren's Immortal",
    year: 2017,
    location: 'China Chess League',
    white: 'Bai Jinshi',
    black: 'Ding Liren',
    opening: 'Nimzo-Indian Defense',
    result: '0-1',
    featuredSide: 'b',
    tags: ['tactical', 'positional'],
    summary:
      'Future World Champion Ding Liren sacrifices his queen on move 16 and then a rook on d4 to hunt White’s king all the way up to h5.',
    significance:
      'Played in the 2017 China Chess League during Ding Liren’s historic 100-game unbeaten streak, this modern masterpiece showed that Romantic-style queen-and-rook sacrifices still thrive in the computer age.',
    whatYouWillLearn:
      'How to recognize when an uncastled king in the center justifies a bold queen sacrifice, use passed pawns and knights to build an inescapable mating net, and keep attacking with every piece in harmony.',
    criticalPly: 40,
    notes: {
      30: '15...dxc3!! Ding gives up his queen to shatter White’s queenside and unleash both knights and rooks.',
      40: '20...Rd4!! Offering a rook in the middle of the board to drag White’s king toward the edge.',
      46: '23...Rd2! Cutting off White’s queen while the knights close the mating net around h4-h5.',
      64: '32...Ne5+ Clean checkmate follows in two moves; White resigned.',
    },
    moves: [
      'd4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'Nf3', 'O-O', 'Bg5', 'c5',
      'e3', 'cxd4', 'Qxd4', 'Nc6', 'Qd3', 'h6', 'Bh4', 'd5', 'Rd1', 'g5',
      'Bg3', 'Ne4', 'Nd2', 'Nc5', 'Qc2', 'd4', 'Nf3', 'e5', 'Nxe5', 'dxc3',
      'Rxd8', 'cxb2+', 'Ke2', 'Rxd8', 'Qxb2', 'Na4', 'Qc2', 'Nc3+', 'Kf3', 'Rd4',
      'h3', 'h5', 'Bh2', 'g4+', 'Kg3', 'Rd2', 'Qb3', 'Ne4+', 'Kh4', 'Be7+',
      'Kxh5', 'Kg7', 'Bf4', 'Bf5', 'Bh6+', 'Kh7', 'Qxb7', 'Rxf2', 'Bg5', 'Rh8',
      'Nxf7', 'Bg6+', 'Kxg4', 'Ne5+',
    ],
  },
];

// Keep The Opera Game first as the welcoming classic, followed by the remaining 49 in chronological order (1834–2023).
const [OPERA_GAME, ...OTHER_CORE_GAMES] = CORE_HISTORIC_GAMES;

export const HISTORIC_GAMES: HistoricGame[] = [
  OPERA_GAME,
  ...[...OTHER_CORE_GAMES, ...HISTORIC_GAMES_EXTENDED, ...HISTORIC_GAMES_MORE].sort((a, b) => a.year - b.year),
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
