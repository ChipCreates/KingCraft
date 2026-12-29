#!/usr/bin/env npx tsx
import assert from 'node:assert/strict';
import {
  buildRemoteLinkUrl,
  classifyIncomingRemoteUpdate,
  decodeRemoteLinkHash,
  generateRemoteGameId,
  REMOTE_LINK_PREFIX,
  SavedRemoteGame,
  validateAndReplayRemoteGame,
} from '../src/engine/remotePlay';
import {
  buildIceServers,
  buildRtcSignalUrl,
  decodeRtcSignalHash,
  encodeRtcSignal,
  isValidIceServerUrl,
  MAX_RTC_DECOMPRESSED_BYTES,
  MAX_RTC_TOKEN_CHARS,
  validateIncomingRtcGameAction,
  validateIncomingRtcMessage,
} from '../src/engine/remoteRtc';
import { START_FEN } from '../src/engine/core';

async function main() {
  // 1. Fool's mate checkmate round-trip (strictly after #)
  const id = generateRemoteGameId();
  const foolsMateUrl = buildRemoteLinkUrl(
    { v: 1, id, c: 'b', m: ['f2f3', 'e7e5', 'g2g4', 'd8h4'] },
    'https://kingcraft.example/play'
  );
  assert.ok(foolsMateUrl.includes(REMOTE_LINK_PREFIX), 'Link must put data after #kc=');
  assert.ok(
    foolsMateUrl.startsWith('https://kingcraft.example/play#kc='),
    'Payload must only appear in URL fragment'
  );

  const decoded = decodeRemoteLinkHash(foolsMateUrl);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) throw new Error('Decode failed');
  const replayed = validateAndReplayRemoteGame(decoded.payload);
  assert.equal(replayed.ok, true);
  if (!replayed.ok) throw new Error('Replay failed');
  assert.equal(replayed.game.isGameOver, true);
  assert.equal(replayed.game.result, '0-1');
  assert.equal(replayed.game.termination, 'Checkmate');

  // 2. Castling (both sides)
  const castleMoves = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'e1g1', 'g8f6', 'd2d3', 'e8g8'];
  const castleRes = validateAndReplayRemoteGame({ v: 1, id: 'castle1', c: 'b', m: castleMoves });
  assert.equal(castleRes.ok, true, 'Castling sequence must be valid');
  if (castleRes.ok) {
    assert.equal(castleRes.game.plies[6].san, 'O-O');
    assert.equal(castleRes.game.plies[9].san, 'O-O');
  }

  // 3. En passant
  const epMoves = ['e2e4', 'a7a6', 'e4e5', 'd7d5', 'e5d6'];
  const epRes = validateAndReplayRemoteGame({ v: 1, id: 'ep1234', c: 'w', m: epMoves });
  assert.equal(epRes.ok, true, 'En passant sequence must be valid');
  if (epRes.ok) {
    assert.equal(epRes.game.plies[4].san, 'exd6');
  }

  // 4. Promotion from custom FEN
  const promoFen = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
  const promoRes = validateAndReplayRemoteGame({
    v: 1,
    id: 'promo1',
    c: 'w',
    fen: promoFen,
    m: ['a7a8q'],
  });
  assert.equal(promoRes.ok, true, 'Promotion must be valid');
  if (promoRes.ok) {
    assert.equal(promoRes.game.plies[0].san, 'a8=Q+');
  }

  // 5. Illegal move rejects the ENTIRE link
  const illegalRes = validateAndReplayRemoteGame({
    v: 1,
    id: 'bad001',
    c: 'w',
    m: ['e2e4', 'e7e5', 'e1e5'], // illegal king teleport
  });
  assert.equal(illegalRes.ok, false, 'Illegal move must reject entire link');

  // 6. Malformed / bad version link rejected
  const badVer = decodeRemoteLinkHash(
    `https://kingcraft.example/#kc=${Buffer.from(JSON.stringify({ v: 99, id: 'abcd', c: 'w', m: [] })).toString('base64url')}`
  );
  assert.equal(badVer.ok, false, 'Unsupported protocol version must be rejected');

  // 7. Merge classification: accept-new, accept-update, ignore-old, conflict
  const saved: SavedRemoteGame = {
    gameId: 'merge1',
    mode: 'link',
    localColor: 'w',
    startFen: START_FEN,
    uciMoves: ['e2e4', 'e7e5'],
    lastUpdatedAt: new Date().toISOString(),
  };

  const incNew = validateAndReplayRemoteGame({ v: 1, id: 'other1', c: 'w', m: ['d2d4'] });
  assert.equal(incNew.ok, true);
  if (incNew.ok) assert.equal(classifyIncomingRemoteUpdate(null, incNew.game).kind, 'accept-new');

  const incExt = validateAndReplayRemoteGame({ v: 1, id: 'merge1', c: 'b', m: ['e2e4', 'e7e5', 'g1f3'] });
  assert.equal(incExt.ok, true);
  if (incExt.ok) assert.equal(classifyIncomingRemoteUpdate(saved, incExt.game).kind, 'accept-update');

  const incOld = validateAndReplayRemoteGame({ v: 1, id: 'merge1', c: 'b', m: ['e2e4'] });
  assert.equal(incOld.ok, true);
  if (incOld.ok) assert.equal(classifyIncomingRemoteUpdate(saved, incOld.game).kind, 'ignore-old');

  const incConflict = validateAndReplayRemoteGame({ v: 1, id: 'merge1', c: 'b', m: ['e2e4', 'c7c5'] });
  assert.equal(incConflict.ok, true);
  if (incConflict.ok) assert.equal(classifyIncomingRemoteUpdate(saved, incConflict.game).kind, 'conflict');

  // 8. Resign / draw / takeback state acceptance at same ply
  const incDrawOffer = validateAndReplayRemoteGame({
    v: 1,
    id: 'merge1',
    c: 'b',
    m: ['e2e4', 'e7e5'],
    draw: { by: 'b', action: 'offer' },
  });
  assert.equal(incDrawOffer.ok, true);
  if (incDrawOffer.ok) {
    assert.equal(classifyIncomingRemoteUpdate(saved, incDrawOffer.game).kind, 'accept-update');
  }

  const savedWithTakeback: SavedRemoteGame = {
    ...saved,
    pendingTakeback: { by: 'w', toPly: 1 },
  };
  const incTakebackAccept = validateAndReplayRemoteGame({
    v: 1,
    id: 'merge1',
    c: 'b',
    m: ['e2e4'],
    takeback: { by: 'b', action: 'accept', toPly: 1 },
  });
  assert.equal(incTakebackAccept.ok, true);
  if (incTakebackAccept.ok) {
    assert.equal(
      classifyIncomingRemoteUpdate(savedWithTakeback, incTakebackAccept.game).kind,
      'accept-update'
    );
  }

  // 9. Phase 2 WebRTC signaling compression round-trip
  const encodedOffer = await encodeRtcSignal({
    v: 1,
    kind: 'offer',
    gameId: 'rtc12345',
    hostColor: 'w',
    m: ['e2e4'],
    clockInitialMs: 600_000,
    clockIncrementMs: 5_000,
    sdp: {
      type: 'offer',
      sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n'.repeat(8),
    },
  });
  const offerUrl = buildRtcSignalUrl(encodedOffer, 'https://kingcraft.example/');
  assert.ok(offerUrl.includes('#kcrtc=offer.'), 'RTC offer must live after #kcrtc=offer.');
  const decodedOffer = await decodeRtcSignalHash(offerUrl);
  assert.equal(decodedOffer.ok, true);
  if (decodedOffer.ok) {
    assert.equal(decodedOffer.envelope.gameId, 'rtc12345');
    assert.equal(decodedOffer.envelope.hostColor, 'w');
    assert.deepEqual(decodedOffer.envelope.m, ['e2e4']);
  }

  // 10. Untrusted RTC data-channel validation
  assert.equal(validateIncomingRtcMessage('not json'), null);
  assert.equal(validateIncomingRtcMessage(JSON.stringify({ type: 'move', uci: 'INVALID', ply: 1 })), null);
  assert.deepEqual(
    validateIncomingRtcMessage(JSON.stringify({ type: 'move', uci: 'e2e4', ply: 1 })),
    { type: 'move', uci: 'e2e4', ply: 1, whiteClockMs: undefined, blackClockMs: undefined }
  );

  // 11. H1: Decompression bomb & token-length cap rejection
  const oversizedToken = `offer.j.${'A'.repeat(MAX_RTC_TOKEN_CHARS + 10)}`;
  const oversizedRes = await decodeRtcSignalHash(`#kcrtc=${oversizedToken}`);
  assert.equal(oversizedRes.ok, false, 'Oversized RTC token must be rejected');

  if (typeof CompressionStream !== 'undefined') {
    const bombInput = new Uint8Array(MAX_RTC_DECOMPRESSED_BYTES + 20_000);
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    await writer.write(bombInput);
    await writer.close();
    const bombCompressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    const bombB64 = Buffer.from(bombCompressed).toString('base64url');
    const bombRes = await decodeRtcSignalHash(`#kcrtc=offer.z.${bombB64}`);
    assert.equal(bombRes.ok, false, 'Decompression bomb exceeding byte cap must be rejected');
  }

  // 12. M2: ICE URL scheme validation
  assert.equal(isValidIceServerUrl('stun:stun.l.google.com:19302'), true);
  assert.equal(isValidIceServerUrl('turns:relay.example.com:5349'), true);
  assert.equal(isValidIceServerUrl(''), true);
  assert.equal(isValidIceServerUrl('https://evil.example/'), false);
  assert.equal(isValidIceServerUrl('javascript:alert(1)'), false);
  const filteredIce = buildIceServers({
    stunUrl: 'http://bad-scheme.example',
    turnUrl: 'turn:valid.example:3478',
    turnUsername: 'u',
    turnCredential: 'p',
  });
  assert.equal(filteredIce.length, 1, 'Invalid ICE URL schemes must be filtered out');

  // 13. H4: Phase 1 authorization / forgery protections
  const forgedResign = validateAndReplayRemoteGame({
    v: 1,
    id: 'merge1',
    c: 'b',
    m: ['e2e4', 'e7e5'],
    resign: 'w', // opponent trying to claim WE resigned
  });
  assert.equal(forgedResign.ok, true);
  if (forgedResign.ok) {
    assert.equal(classifyIncomingRemoteUpdate(saved, forgedResign.game).kind, 'conflict');
  }

  const spoofedSender = validateAndReplayRemoteGame({
    v: 1,
    id: 'merge1',
    c: 'w', // claiming to be our own color
    m: ['e2e4', 'e7e5', 'g1f3'],
  });
  assert.equal(spoofedSender.ok, true);
  if (spoofedSender.ok) {
    assert.equal(classifyIncomingRemoteUpdate(saved, spoofedSender.game).kind, 'conflict');
  }

  const unofferedDrawAccept = validateAndReplayRemoteGame({
    v: 1,
    id: 'merge1',
    c: 'b',
    m: ['e2e4', 'e7e5'],
    draw: { by: 'b', action: 'accept' }, // no pending draw offer from us
  });
  assert.equal(unofferedDrawAccept.ok, true);
  if (unofferedDrawAccept.ok) {
    assert.equal(
      classifyIncomingRemoteUpdate(saved, unofferedDrawAccept.game).kind,
      'ignore-old'
    );
  }

  const finishedSaved: SavedRemoteGame = { ...saved, resign: 'b' };
  const afterFinishMove = validateAndReplayRemoteGame({
    v: 1,
    id: 'merge1',
    c: 'b',
    m: ['e2e4', 'e7e5', 'g1f3'],
  });
  assert.equal(afterFinishMove.ok, true);
  if (afterFinishMove.ok) {
    assert.equal(
      classifyIncomingRemoteUpdate(finishedSaved, afterFinishMove.game).kind,
      'conflict'
    );
  }

  // 14. H3: Phase 2 WebRTC strict action authorization
  // Local player is White; after 1. e4 e5 it is White's turn, so opponent MUST NOT move
  assert.equal(
    validateIncomingRtcGameAction(saved, { type: 'move', uci: 'g1f3', ply: 3 }).ok,
    false,
    'Opponent cannot play a move on local player turn'
  );
  assert.equal(
    validateIncomingRtcGameAction(saved, { type: 'resign', by: 'w' }).ok,
    false,
    'Opponent cannot resign on local player behalf'
  );
  assert.equal(
    validateIncomingRtcGameAction(saved, { type: 'draw', by: 'b', action: 'accept' }).ok,
    false,
    'Opponent cannot accept a draw without a pending local offer'
  );
  assert.equal(
    validateIncomingRtcGameAction(saved, { type: 'takeback', by: 'b', action: 'accept', toPly: 1 }).ok,
    false,
    'Opponent cannot accept a takeback without a pending local request'
  );
  assert.equal(
    validateIncomingRtcGameAction(savedWithTakeback, { type: 'takeback', by: 'b', action: 'accept', toPly: 1 }).ok,
    true,
    'Opponent can accept matching pending local takeback'
  );

  // Opponent CAN move when it is Black's turn
  const whiteMoved: SavedRemoteGame = { ...saved, uciMoves: ['e2e4'] };
  assert.equal(
    validateIncomingRtcGameAction(whiteMoved, { type: 'move', uci: 'e7e5', ply: 2 }).ok,
    true,
    'Opponent can play a legal move on their own turn'
  );

  console.log('check-remote: ALL 14 REMOTE PLAY & SECURITY CHECKS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
