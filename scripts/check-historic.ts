// Content-integrity check: replays all 80 historic games against chess-core
// and verifies legal movetext, criticalPly bounds, unique IDs, and terminal results.
// Run: npx tsx scripts/check-historic.ts

import { gameStatus } from '../src/engine/core';
import { HISTORIC_GAMES, replayHistoricGame } from '../src/engine/historicGames';

let failures = 0;
function fail(msg: string) {
  console.error(`FAIL ${msg}`);
  failures++;
}

if (HISTORIC_GAMES.length !== 80) {
  fail(`Expected 80 historic games, found ${HISTORIC_GAMES.length}`);
}

const seenIds = new Set<string>();
let minYear = Infinity;
let maxYear = -Infinity;

for (const game of HISTORIC_GAMES) {
  if (seenIds.has(game.id)) {
    fail(`Duplicate historic game id '${game.id}'`);
  }
  seenIds.add(game.id);
  if (game.year < minYear) minYear = game.year;
  if (game.year > maxYear) maxYear = game.year;

  if (game.moves.length === 0) {
    fail(`Game '${game.id}' has no moves`);
    continue;
  }
  if (game.criticalPly < 1 || game.criticalPly > game.moves.length) {
    fail(
      `Game '${game.id}' criticalPly ${game.criticalPly} out of bounds (1..${game.moves.length})`
    );
  }

  const replayed = replayHistoricGame(game);
  if (!replayed.valid) {
    fail(`Replay failed for '${game.id}': ${replayed.error}`);
    continue;
  }
  if (replayed.plies.length !== game.moves.length) {
    fail(
      `Game '${game.id}' replayed ${replayed.plies.length}/${game.moves.length} plies`
    );
    continue;
  }

  const finalPos = replayed.plies[replayed.plies.length - 1].positionAfter;
  const st = gameStatus(finalPos);
  if (st.kind === 'Checkmate') {
    const expected = st.winner === 'w' ? '1-0' : '0-1';
    if (game.result !== expected) {
      fail(
        `Game '${game.id}' ends in checkmate (${expected}) but result tag is '${game.result}'`
      );
    }
  } else if (st.kind === 'Draw') {
    if (game.result !== '1/2-1/2') {
      fail(
        `Game '${game.id}' ends in automatic draw (${st.reason}) but result tag is '${game.result}'`
      );
    }
  }
}

if (failures > 0) {
  console.error(`${failures} historic archive integrity check(s) failed`);
  process.exit(1);
}
console.log(
  `PASS All ${HISTORIC_GAMES.length} historic games (${minYear}–${maxYear}) replayed cleanly with valid results`
);
