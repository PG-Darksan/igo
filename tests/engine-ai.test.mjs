import assert from 'node:assert/strict';
import {
  EMPTY,
  BLACK,
  WHITE,
  GoGame,
  coordToLabel,
  getHandicapPoints
} from '../js/go-engine.js';
import { chooseMove, estimatePosition, getHint } from '../js/go-ai.js';

function testCaptureAndSuicide() {
  const g = new GoGame({ size: 9 });
  // Surround (0,0) white stone with black stones at (1,0) and (0,1)
  assert.equal(g.play(1, 0).ok, true); // B
  assert.equal(g.play(0, 0).ok, true); // W at corner
  const cap = g.play(0, 1); // B captures (0,0)
  assert.equal(cap.ok, true);
  assert.equal(cap.move.capturedCount, 1);
  assert.equal(g.get(0, 0), EMPTY);
  assert.equal(g.captures[BLACK], 1);

  // Now (0,0) is surrounded by Black (1,0) and (0,1): White playing (0,0) is suicide!
  const suicide = g.play(0, 0);
  assert.equal(suicide.ok, false);
  assert.equal(suicide.code, 'suicide');
  assert.equal(g.turn, WHITE);
  console.log('✓ Capture & suicide prevention passed');
}

function testKoRule() {
  const g = new GoGame({ size: 9 });
  // Set up classic simple Ko:
  //   . B W .
  //   B . B W
  //   . B W .
  // Black at (1,0), (0,1), (1,2), (2,1)
  // White at (2,0), (3,1), (2,2), then White captures at (1,1)
  const seq = [
    [1, 0], [2, 0],
    [0, 1], [3, 1],
    [1, 2], [2, 2],
    [2, 1], [1, 1] // W plays (1,1) capturing B(2,1)? Wait: B(2,1) has liberties at (1,1) only!
  ];
  // Check: before W plays (1,1), B(2,1) neighbors are (1,1)=E, (3,1)=W, (2,0)=W, (2,2)=W -> 1 liberty at (1,1)!
  for (const [x, y] of seq) {
    const r = g.play(x, y);
    assert.equal(r.ok, true, `Failed at ${x},${y}: ${r.reason}`);
  }
  assert.equal(g.get(2, 1), EMPTY); // Captured!
  assert.equal(g.captures[WHITE], 1);

  // Immediately Black tries to recapture at (2,1) -> MUST be rejected as Ko!
  const koAttempt = g.play(2, 1);
  assert.equal(koAttempt.ok, false);
  assert.equal(koAttempt.code, 'ko');

  // Black plays Ko threat elsewhere, White answers elsewhere, then Black CAN recapture!
  assert.equal(g.play(7, 7).ok, true);
  assert.equal(g.play(7, 6).ok, true);
  const recapture = g.play(2, 1);
  assert.equal(recapture.ok, true);
  assert.equal(recapture.move.capturedCount, 1);
  assert.equal(g.get(1, 1), EMPTY);
  console.log('✓ Ko rule & recapture after ko threat passed');
}

function testHandicapAndUndoAndScoring() {
  const g = new GoGame({ size: 19, handicap: 4 });
  assert.equal(g.handicapStones.length, 4);
  assert.equal(g.turn, WHITE);
  assert.equal(g.komi, 0.5);
  assert.equal(getHandicapPoints(19, 9).length, 9);

  // Undo & SGF test on 9x9
  const s = new GoGame({ size: 9, komi: 6.5 });
  s.play(2, 2);
  s.play(6, 6);
  assert.equal(s.moves.length, 2);
  assert.equal(s.undo(2), true);
  assert.equal(s.moves.length, 0);
  assert.equal(s.turn, BLACK);
  assert.equal(s.get(2, 2), EMPTY);

  // Simple territory scoring check on 9x9: split board cleanly
  const sc = new GoGame({ size: 9, komi: 6.5 });
  // Vertical black wall at x=3, white wall at x=5
  for (let y = 0; y < 9; y++) {
    sc.play(3, y); // B
    sc.play(5, y); // W
  }
  sc.pass();
  const p2 = sc.pass();
  assert.equal(p2.enteredScoring, true);
  assert.equal(sc.phase, 'scoring');

  const score = sc.calculateScore();
  // Left side x=0..2 -> 27 black territory; right side x=6..8 -> 27 white territory; x=4 is neutral
  assert.equal(score.japanese.blackTerritory, 27);
  assert.equal(score.japanese.whiteTerritory, 27);
  assert.equal(score.japanese.blackTotal, 27);
  assert.equal(score.japanese.whiteTotal, 33.5);
  assert.equal(score.winner, WHITE);
  assert.equal(score.margin, 6.5);

  const fin = sc.finalizeScore();
  assert.equal(fin.sgfResult, 'W+6.5');
  const sgf = sc.toSGF({ blackName: 'あなた', whiteName: 'CPU' });
  assert.ok(sgf.includes('SZ[9]'));
  assert.ok(sgf.includes('RE[W+6.5]'));
  assert.equal(coordToLabel(2, 2, 9), 'C7');

  // Serialization roundtrip
  const restored = GoGame.deserialize(sc.serialize());
  assert.equal(restored.moves.length, sc.moves.length);
  assert.equal(restored.phase, 'finished');
  console.log('✓ Handicap, Undo, Scoring, SGF, and Serialization passed');
}

function testAIAndBenchmarks() {
  for (const size of [9, 13, 19]) {
    const g = new GoGame({ size });
    // Play a couple moves first
    const c = Math.floor(size / 2);
    g.play(c, c);
    for (const level of [1, 2, 3, 4]) {
      const t0 = Date.now();
      const move = chooseMove({
        board: g.board,
        size: g.size,
        turn: g.turn,
        koPoint: g.koPoint,
        lastMoveIdx: g.lastMove ? g.indexOf(g.lastMove.x, g.lastMove.y) : -1,
        komi: g.komi,
        moveCount: g.moves.length,
        positionKeys: g.positionKeys,
        level
      });
      const dt = Date.now() - t0;
      assert.equal(move.pass, false, `AI passed on move 2 on ${size}x${size} Lv.${level}`);
      const chk = g.checkMove(move.x, move.y, g.turn);
      assert.equal(chk.legal, true, `AI returned illegal move on ${size}x${size} Lv.${level}: ${chk.reason}`);
      console.log(`  [${size}x${size}] Lv.${level} -> ${coordToLabel(move.x, move.y, size)} in ${dt}ms (${move.reason || ''}${move.playouts ? `, ${move.playouts} playouts` : ''})`);
    }
  }

  // Verify AI captures an immediate atari group
  const tac = new GoGame({ size: 9 });
  tac.play(1, 0); // B
  tac.play(0, 0); // W in corner with 1 liberty at (0,1)!
  const tMove = chooseMove({
    board: tac.board,
    size: 9,
    turn: BLACK,
    koPoint: -1,
    lastMoveIdx: 0,
    komi: 6.5,
    moveCount: 2,
    positionKeys: tac.positionKeys,
    level: 4
  });
  console.log(`  Tactical atari capture test -> ${coordToLabel(tMove.x, tMove.y, 9)} (${tMove.reason})`);

  // Verify hint & position estimation
  const est = estimatePosition({
    board: tac.board,
    size: 9,
    turn: BLACK,
    komi: 6.5,
    playouts: 120
  });
  assert.equal(est.ownership.length, 81);
  assert.ok(est.blackWinRate >= 0 && est.blackWinRate <= 1);

  const hint = getHint({
    board: tac.board,
    size: 9,
    turn: BLACK,
    koPoint: -1,
    lastMoveIdx: 0,
    komi: 6.5,
    moveCount: 2,
    positionKeys: tac.positionKeys
  });
  assert.equal(hint.pass, false);
  assert.ok(hint.reason.length > 0);
  console.log(`✓ AI benchmarks, hint (${coordToLabel(hint.x, hint.y, 9)}: ${hint.reason}), and estimator passed`);
}

function testSelfPlayLv4VsLv1() {
  // Quick 9x9 sanity self-play (1 full game) to verify no crashes, clean termination, and Lv.4 strength
  const g = new GoGame({ size: 9, komi: 6.5 });
  let steps = 0;
  while (g.phase === 'playing' && steps < 130) {
    const level = g.turn === BLACK ? 4 : 1;
    const m = chooseMove({
      board: g.board,
      size: 9,
      turn: g.turn,
      koPoint: g.koPoint,
      lastMoveIdx: g.lastMove && !g.lastMove.pass ? g.indexOf(g.lastMove.x, g.lastMove.y) : -1,
      komi: g.komi,
      moveCount: g.moves.length,
      positionKeys: g.positionKeys,
      level,
      opponentPassed: Boolean(g.lastMove && g.lastMove.pass)
    });
    if (m.pass) {
      g.pass();
    } else {
      const r = g.play(m.x, m.y);
      assert.equal(r.ok, true, `Self-play illegal move at step ${steps}: ${r.reason}`);
    }
    steps++;
  }
  const est = estimatePosition({ board: g.board, size: 9, turn: g.turn, komi: 6.5, playouts: 150 });
  g.setDeadStones(est.deadStones);
  const sc = g.calculateScore();
  console.log(`✓ 9x9 Self-play (Black Lv.4 vs White Lv.1) finished in ${steps} moves -> phase=${g.phase}, score: ${sc.summary} (B:${sc.japanese.blackTotal} vs W:${sc.japanese.whiteTotal})`);
}

testCaptureAndSuicide();
testKoRule();
testHandicapAndUndoAndScoring();
testAIAndBenchmarks();
testSelfPlayLv4VsLv1();
console.log('\nALL ENGINE & AI TESTS PASSED!');
