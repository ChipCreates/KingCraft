// Exact tablebase verification: known longest mates + probe sanity.
// Run: npx tsx scripts/check-tablebase.ts
import { parseFen } from '../src/engine/core';
import { probeTablebaseExtra, tablebaseExtraStats } from '../src/engine/tablebaseExtra';

let failures = 0;
const check = (name: string, cond: boolean, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${detail}`);
  if (!cond) failures++;
};

for (const [pair, expectedMoves] of [['BN', 33], ['BB', 19]] as const) {
  const t0 = Date.now();
  const stats = tablebaseExtraStats(pair);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  // Longest mate in moves -> plies with defender to move = 2*moves
  // (mate lands on the winner's Nth move).
  check(
    `K${pair}vK longest mate ${expectedMoves}`,
    stats.maxDtmPlies === 2 * expectedMoves,
    `maxDtmPlies=${stats.maxDtmPlies} legalStates=${stats.legalStates} solve=${secs}s`
  );
}

const probe = (fen: string) => {
  const parsed = parseFen(fen);
  if (!parsed.ok) throw new Error(`bad fen ${fen}`);
  return probeTablebaseExtra(parsed.position);
};

// KBN mate-in-1 pattern: Bc7? Use known mate: BK a8, WK c7 covers b7/b8,
// Nb6 covers a8. White to move mates with Nb6 already delivered is mate;
// instead test position before: Nd7-b6# with Ba7? Bishop must not block.
// BK a8, WK c6, Bd6, Nd7: Nb6#? WK c6 covers b7, Bd6 covers b8, Nb6 covers a8.
const mate1 = probe('k7/3N4/1K6/1B6/8/8/8/8 w - - 0 1');
check('KBN mate in 1', mate1?.wdl === 'win' && mate1?.dtm === 1, JSON.stringify(mate1));

// Already checkmated black: BK a8, WK c6, Bd6, Nb6.
const mated = probe('k7/3N4/1KB5/8/8/8/8/8 b - - 0 1');
check('KBN checkmated side to move loses dtm0', mated?.wdl === 'loss' && mated?.dtm === 0, JSON.stringify(mated));

// KBB mate in 1: BK a8, WK c7, bishops d6+e5: Bc7? Bd6-b8? Use Bb7# pattern:
// BK a8, WK c6 covers b7, Bd6 covers b8, Be5-a1 diagonal... Ba1-b2 no.
// Known: bishops on b7? Construct mate delivered: BK a8, Bb7 covers a8/a6/c8,
// WK c6 covers b7/b6, Bc5 covers b6/a7. Black to move is mated.
const bbMated = probe('k7/1B6/1K1B4/8/8/8/8/8 b - - 0 1');
check('KBB checkmated side to move loses dtm0', bbMated?.wdl === 'loss' && bbMated?.dtm === 0, JSON.stringify(bbMated));

// Same-colour bishops cannot force mate from a neutral position: draw.
const sameColour = probe('4k3/8/8/3B4/4B3/8/8/4K3 w - - 0 1');
check('KBB same-colour bishops draw', sameColour?.wdl === 'draw', JSON.stringify(sameColour));

// Black-strong normalization: mirror of KBN mate in 1 with colors swapped.
// BK(strong) c3, Bd3, Nd2, WK a1: Nb3# pattern by symmetry.
const blackStrong = probe('8/8/8/8/1b6/1k6/3n4/K7 b - - 0 1');
check('KBN black-strong mate in 1', blackStrong?.wdl === 'win' && blackStrong?.dtm === 1, JSON.stringify(blackStrong));

// Unsupported material returns null.
check('KQvK not handled by extra solver', probe('4k3/8/8/8/8/8/8/3QK3 w - - 0 1') === null);

if (failures > 0) {
  console.error(`${failures} tablebase checks failed`);
  process.exit(1);
}
console.log('All tablebase checks passed');
