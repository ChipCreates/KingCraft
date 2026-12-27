// FIDE-exact rules checks for the TypeScript board-legality presentation layer (core.ts); engine computation is Rust/WASM only.
// Run: npx tsx scripts/check-rules.ts
import {
  canPossiblyCheckmate,
  claimableDraw,
  claimDrawWithMove,
  computeHash,
  gameStatus,
  hasLegalEpCapture,
  isInsufficientMaterial,
  makeMove,
  makeNullMove,
  parseFen,
  parseUciMove,
  perft,
  Position,
  repetitionCount,
  startPosition,
} from '../src/engine/core';

let failures = 0;
function check(name: string, cond: boolean) {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`);
  if (!cond) failures++;
}
function mustFen(fen: string): Position {
  const r = parseFen(fen);
  if (!r.ok) throw new Error(`${fen}: ${r.error}`);
  return r.position;
}
function play(pos: Position, ucis: string[]): Position {
  let cur = pos;
  for (const u of ucis) {
    const mv = parseUciMove(cur, u);
    if (!mv) throw new Error(`illegal ${u}`);
    cur = makeMove(cur, mv);
  }
  return cur;
}
function shuffle(pos: Position, cycles: number): Position {
  let cur = pos;
  for (let i = 0; i < cycles; i++) cur = play(cur, ['g1f3', 'g8f6', 'f3g1', 'f6g8']);
  return cur;
}

const three = shuffle(startPosition(), 2);
check('threefold claimable not automatic',
  repetitionCount(three) === 3 && gameStatus(three).kind === 'Ongoing' &&
  claimableDraw(three).threefoldRepetition);
const five = shuffle(startPosition(), 4);
check('fivefold automatic',
  gameStatus(five).kind === 'Draw' &&
  (gameStatus(five) as { reason?: string }).reason === 'FivefoldRepetition');
const claim50 = mustFen('k7/8/8/8/8/3RK3/8/8 w - - 100 80');
check('50-move claimable', gameStatus(claim50).kind === 'Ongoing' && claimableDraw(claim50).fiftyMoveRule);
const auto75 = mustFen('k7/8/8/8/8/3RK3/8/8 w - - 150 105');
check('75-move automatic',
  (gameStatus(auto75) as { reason?: string }).reason === 'SeventyFiveMoveRule');

const announced = play(shuffle(startPosition(), 1), ['g1f3', 'g8f6', 'f3g1']);
check('claim with announced move (threefold)',
  claimDrawWithMove(announced, parseUciMove(announced, 'f6g8')!) === 'ThreefoldRepetition');
const announced50 = mustFen('k7/8/8/8/8/3RK3/8/8 w - - 99 80');
check('claim with announced move (50-move)',
  claimDrawWithMove(announced50, parseUciMove(announced50, 'e3e2')!) === 'FiftyMoveRule');

check('KNN vs K not dead', !isInsufficientMaterial(mustFen('k7/8/8/8/8/3NK3/8/5N2 w - - 0 1')));
check('KB vs KB same colour dead',
  isInsufficientMaterial(mustFen('k7/8/8/8/5b2/3KB3/8/8 w - - 0 1')));
check('timeout KNN win stands',
  canPossiblyCheckmate(mustFen('k7/8/8/8/8/3NK3/8/5N2 w - - 0 1'), 'w'));
check('timeout KB draw',
  !canPossiblyCheckmate(mustFen('k7/8/8/8/8/3BK3/8/8 w - - 0 1'), 'w'));
check('timeout blocked pawn mate possible via capture/promotion',
  canPossiblyCheckmate(mustFen('8/8/8/p7/P7/8/8/K1k5 w - - 0 1'), 'w'));

for (const fen of [
  '7k/8/8/8/8/8/8/K7 w K - 0 1',
  'r3k2r/8/8/8/8/8/8/R3K2R w KK - 0 1',
  '8/8/8/4k3/8/8/8/4K3 w - e6 0 1',
  '8/8/4P3/4k3/4p3/8/8/4K3 b - e3 0 1',
  '8/8/8/4k3/8/8/8/4K3 w - - -1 1',
  '4k3/4Q3/8/8/8/8/8/4K3 w - - 0 1',
]) {
  check(`FEN rejected: ${fen}`, !parseFen(fen).ok);
}
check('valid EP FEN', parseFen('8/8/8/4k3/3P4/8/8/4K3 b - d3 0 1').ok);
check('null move preserves clock',
  makeNullMove(mustFen('k7/8/8/8/8/3RK3/8/8 w - - 99 80')).halfmoveClock === 99);
check('perft startpos d3', perft(startPosition(), 3) === 8902);

// En-passant canonical repetition hashing (FIDE Art. 9.2.2)
{
  const afterE4 = play(startPosition(), ['e2e4']);
  check('EP no adjacent pawn: hasLegalEpCapture is false', !hasLegalEpCapture(afterE4));
  check('EP no adjacent pawn: incremental hash matches computeHash', afterE4.hash === computeHash(afterE4));
  const cyc1 = play(afterE4, ['g8f6', 'g1f3', 'f6g8', 'f3g1']);
  check('EP no adjacent pawn: 1 cycle gives repetitionCount 2', repetitionCount(cyc1) === 2 && cyc1.hash === afterE4.hash);
  const cyc2 = play(cyc1, ['g8f6', 'g1f3', 'f6g8', 'f3g1']);
  check('EP no adjacent pawn: 2 cycles gives threefold', repetitionCount(cyc2) === 3 && claimableDraw(cyc2).threefoldRepetition);
}
{
  const pinnedStart = mustFen('4k3/4p3/8/K2P3r/8/8/8/7R b - - 0 1');
  const afterPush = play(pinnedStart, ['e7e5']);
  const noEp = mustFen('4k3/8/8/K2Pp2r/8/8/8/7R w - - 0 2');
  check('EP pinned pawn: hasLegalEpCapture is false', !hasLegalEpCapture(afterPush));
  check('EP pinned pawn: hash equals no-EP position', afterPush.hash === noEp.hash && afterPush.hash === computeHash(afterPush));
  const rep3 = play(afterPush, ['h1g1', 'e8d8', 'g1h1', 'd8e8', 'h1g1', 'e8d8', 'g1h1', 'd8e8']);
  check('EP pinned pawn: 2 cycles gives threefold', repetitionCount(rep3) === 3 && claimableDraw(rep3).threefoldRepetition);
}
{
  const legalEpStart = mustFen('4k3/4p3/8/3P4/8/8/8/4K2R b - - 0 1');
  const afterPush = play(legalEpStart, ['e7e5']);
  const noEp = mustFen('4k3/8/8/3Pp3/8/8/8/4K2R w - - 0 2');
  check('EP legal capture: hasLegalEpCapture is true', hasLegalEpCapture(afterPush));
  check('EP legal capture: hash differs from no-EP position', afterPush.hash !== noEp.hash && afterPush.hash === computeHash(afterPush));
  const c1 = play(afterPush, ['h1g1', 'e8d8', 'g1h1', 'd8e8']);
  check('EP legal capture: after right expires, 1st no-EP occurrence has count 1', c1.hash === noEp.hash && repetitionCount(c1) === 1);
  const c2 = play(c1, ['h1g1', 'e8d8', 'g1h1', 'd8e8']);
  check('EP legal capture: 2nd no-EP occurrence not yet threefold', repetitionCount(c2) === 2 && !claimableDraw(c2).threefoldRepetition);
  const c3 = play(c2, ['h1g1', 'e8d8', 'g1h1', 'd8e8']);
  check('EP legal capture: 3rd no-EP occurrence is threefold', repetitionCount(c3) === 3 && claimableDraw(c3).threefoldRepetition);
}

if (failures > 0) {
  console.error(`${failures} rules check(s) failed`);
  process.exit(1);
}
console.log('All TS rules checks passed');
