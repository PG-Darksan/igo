/**
 * 幽玄囲碁 — CPU対局 AI エンジン (Lv.1 入門 〜 Lv.4 上級)
 * - ゼロアロケーション高速盤面シミュレータ (TypedArray + スタンプ配列)
 * - 戦術ヒューリスティック (アタリ救出・捕獲・シチョウ/切り・3x3局所形・布石優先)
 * - UCT + RAVE (AMAF) モンテカルロ木探索 (MCTS) + 重み付き戦術プレイアウト
 * - リアルタイム形勢判断・地合いヒートマップ・自動死石判定・日本語ヒント解説
 */

import {
  EMPTY,
  BLACK,
  WHITE,
  opponentOf,
  getNeighborTable,
  getStarPoints,
  boardToKey
} from './go-engine.js';

// Precompute 8-way (diagonal) neighbors per board size
const diagCache = new Map();
function getDiagTable(size) {
  if (diagCache.has(size)) return diagCache.get(size);
  const total = size * size;
  const table = new Array(total);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const list = [];
      if (x > 0 && y > 0) list.push(idx - size - 1);
      if (x < size - 1 && y > 0) list.push(idx - size + 1);
      if (x > 0 && y < size - 1) list.push(idx + size - 1);
      if (x < size - 1 && y < size - 1) list.push(idx + size + 1);
      table[idx] = Int16Array.from(list);
    }
  }
  diagCache.set(size, table);
  return table;
}

// Reusable scratch buffers for fast playouts (zero heap allocation inside loop)
class PlayoutScratch {
  constructor(size) {
    this.size = size;
    this.total = size * size;
    this.board = new Uint8Array(this.total);
    this.visited = new Int32Array(this.total);
    this.libSeen = new Int32Array(this.total);
    this.queue = new Int32Array(this.total);
    this.groupStones = new Int32Array(this.total);
    this.candidates = new Int32Array(this.total);
    this.amaf = new Int8Array(this.total); // 0 none, 1 black first, 2 white first
    this.stamp = 1;
    this.neighbors = getNeighborTable(size);
    this.diags = getDiagTable(size);
  }

  nextStamp() {
    this.stamp++;
    if (this.stamp > 1000000000) {
      this.visited.fill(0);
      this.libSeen.fill(0);
      this.stamp = 1;
    }
    return this.stamp;
  }

  /**
   * Count liberties of group at `startIdx`, stopping early once >= `limit`
   * Also fills `this.groupStones[0..stoneCount-1]` and returns { stoneCount, libCount, firstLib }
   */
  scanGroup(board, startIdx, limit = 3) {
    const color = board[startIdx];
    const vStamp = this.nextStamp();
    const lStamp = this.nextStamp();
    const visited = this.visited;
    const libSeen = this.libSeen;
    const queue = this.queue;
    const stones = this.groupStones;
    const neighbors = this.neighbors;

    let head = 0;
    let tail = 0;
    let stoneCount = 0;
    let libCount = 0;
    let firstLib = -1;

    visited[startIdx] = vStamp;
    queue[tail++] = startIdx;

    while (head < tail) {
      const cur = queue[head++];
      stones[stoneCount++] = cur;
      const nbs = neighbors[cur];
      for (let i = 0; i < nbs.length; i++) {
        const nb = nbs[i];
        const v = board[nb];
        if (v === EMPTY) {
          if (libSeen[nb] !== lStamp) {
            libSeen[nb] = lStamp;
            if (firstLib === -1) firstLib = nb;
            libCount++;
            if (libCount >= limit) {
              return { stoneCount, libCount, firstLib };
            }
          }
        } else if (v === color && visited[nb] !== vStamp) {
          visited[nb] = vStamp;
          queue[tail++] = nb;
        }
      }
    }
    return { stoneCount, libCount, firstLib };
  }

  /**
   * Fast check if group at `startIdx` has ZERO liberties; if so, removes all stones and returns count
   */
  captureIfDead(board, startIdx) {
    const color = board[startIdx];
    const vStamp = this.nextStamp();
    const visited = this.visited;
    const queue = this.queue;
    const stones = this.groupStones;
    const neighbors = this.neighbors;

    let head = 0;
    let tail = 0;
    let stoneCount = 0;

    visited[startIdx] = vStamp;
    queue[tail++] = startIdx;

    while (head < tail) {
      const cur = queue[head++];
      stones[stoneCount++] = cur;
      const nbs = neighbors[cur];
      for (let i = 0; i < nbs.length; i++) {
        const nb = nbs[i];
        const v = board[nb];
        if (v === EMPTY) {
          return 0; // Still alive!
        }
        if (v === color && visited[nb] !== vStamp) {
          visited[nb] = vStamp;
          queue[tail++] = nb;
        }
      }
    }

    // Dead! Remove all stones
    for (let i = 0; i < stoneCount; i++) {
      board[stones[i]] = EMPTY;
    }
    return stoneCount;
  }

  hasAnyLiberty(board, startIdx) {
    const color = board[startIdx];
    const vStamp = this.nextStamp();
    const visited = this.visited;
    const queue = this.queue;
    const neighbors = this.neighbors;

    let head = 0;
    let tail = 0;
    visited[startIdx] = vStamp;
    queue[tail++] = startIdx;

    while (head < tail) {
      const cur = queue[head++];
      const nbs = neighbors[cur];
      for (let i = 0; i < nbs.length; i++) {
        const nb = nbs[i];
        const v = board[nb];
        if (v === EMPTY) return true;
        if (v === color && visited[nb] !== vStamp) {
          visited[nb] = vStamp;
          queue[tail++] = nb;
        }
      }
    }
    return false;
  }

  /**
   * Check whether `idx` is a single-point true eye for `color` (should not fill in playout)
   */
  isTrueEye(board, idx, color) {
    const nbs = this.neighbors[idx];
    for (let i = 0; i < nbs.length; i++) {
      if (board[nbs[i]] !== color) return false;
    }
    const opp = opponentOf(color);
    const dgs = this.diags[idx];
    let badDiags = 0;
    // Edge or corner: 0 opponent diagonals allowed; interior: at most 1
    const maxBad = dgs.length < 4 ? 0 : 1;
    for (let i = 0; i < dgs.length; i++) {
      if (board[dgs[i]] === opp) {
        badDiags++;
        if (badDiags > maxBad) return false;
      }
    }
    return true;
  }

  /**
   * Attempt to play `color` at `idx` on `board` with simple `koPoint`.
   * Returns { ok, nextKo, captured } — mutates `board` ONLY if legal!
   */
  playFast(board, idx, color, koPoint) {
    if (board[idx] !== EMPTY || idx === koPoint) {
      return { ok: false, nextKo: koPoint, captured: 0 };
    }
    const opp = opponentOf(color);
    const nbs = this.neighbors[idx];

    // Quick check: if surrounded by no enemy and has empty neighbor, cannot be suicide & captures 0
    let hasEmpty = false;
    let hasOpp = false;
    for (let i = 0; i < nbs.length; i++) {
      const v = board[nbs[i]];
      if (v === EMPTY) hasEmpty = true;
      else if (v === opp) hasOpp = true;
    }

    board[idx] = color;

    if (!hasOpp) {
      if (hasEmpty || this.hasAnyLiberty(board, idx)) {
        return { ok: true, nextKo: -1, captured: 0 };
      }
      board[idx] = EMPTY;
      return { ok: false, nextKo: koPoint, captured: 0 };
    }

    let totalCaptured = 0;
    let singleCapturedIdx = -1;
    for (let i = 0; i < nbs.length; i++) {
      const nb = nbs[i];
      if (board[nb] === opp) {
        const cap = this.captureIfDead(board, nb);
        if (cap > 0) {
          totalCaptured += cap;
          if (cap === 1) singleCapturedIdx = nb;
        }
      }
    }

    if (totalCaptured === 0 && !hasEmpty && !this.hasAnyLiberty(board, idx)) {
      board[idx] = EMPTY;
      return { ok: false, nextKo: koPoint, captured: 0 };
    }

    let nextKo = -1;
    if (totalCaptured === 1) {
      // Check if placed stone is single stone with 1 liberty (true Ko)
      let adjFriendly = false;
      let emptyCount = 0;
      for (let i = 0; i < nbs.length; i++) {
        const v = board[nbs[i]];
        if (v === color) {
          adjFriendly = true;
          break;
        }
        if (v === EMPTY) emptyCount++;
      }
      if (!adjFriendly && emptyCount === 1) {
        nextKo = singleCapturedIdx;
      }
    }

    return { ok: true, nextKo, captured: totalCaptured };
  }

  /**
   * Check whether playing at `idx` is an obvious self-atari (1 liberty, capturing <= 1 stone and forming >= 2 stones)
   */
  isBadSelfAtari(board, idx, color) {
    const opp = opponentOf(color);
    const nbs = this.neighbors[idx];
    let empties = 0;
    for (let i = 0; i < nbs.length; i++) {
      if (board[nbs[i]] === EMPTY) empties++;
    }
    if (empties >= 2) return false;

    // Check if any adjacent opp is in atari (if so, we capture — usually good!)
    for (let i = 0; i < nbs.length; i++) {
      const nb = nbs[i];
      if (board[nb] === opp) {
        const info = this.scanGroup(board, nb, 2);
        if (info.libCount === 1) return false;
      }
    }

    // Temporarily place and inspect liberties
    board[idx] = color;
    const own = this.scanGroup(board, idx, 2);
    board[idx] = EMPTY;
    return own.libCount <= 1;
  }

  /**
   * Fast Tromp-Taylor area score at end of playout:
   * Returns (blackArea - whiteArea - komi) and optionally updates `ownerSum`
   */
  scorePlayout(board, komi, ownerSum = null) {
    let blackScore = 0;
    let whiteScore = 0;
    const total = this.total;
    const neighbors = this.neighbors;

    for (let i = 0; i < total; i++) {
      const v = board[i];
      if (v === BLACK) {
        blackScore++;
        if (ownerSum) ownerSum[i] += 1;
      } else if (v === WHITE) {
        whiteScore++;
        if (ownerSum) ownerSum[i] -= 1;
      } else {
        // Fast single-point eye/territory check (at playout end almost all empty points are single-point eyes)
        const nbs = neighbors[i];
        let b = false;
        let w = false;
        for (let k = 0; k < nbs.length; k++) {
          const nv = board[nbs[k]];
          if (nv === BLACK) b = true;
          else if (nv === WHITE) w = true;
        }
        if (b && !w) {
          blackScore++;
          if (ownerSum) ownerSum[i] += 1;
        } else if (w && !b) {
          whiteScore++;
          if (ownerSum) ownerSum[i] -= 1;
        }
      }
    }

    return blackScore - whiteScore - komi;
  }
}

/**
 * Evaluate tactical & positional heuristic score for a single legal move `idx` on `board`
 * Used both for Lv.1/Lv.2 AI, MCTS progressive priors, 19x19 candidate filtering, and Hint reasons!
 */
function evaluateMoveHeuristic(board, size, idx, color, lastMoveIdx, moveCount, scratch) {
  const opp = opponentOf(color);
  const neighbors = scratch.neighbors;
  const diags = scratch.diags;
  const nbs = neighbors[idx];
  const dgs = diags[idx];
  const x = idx % size;
  const y = Math.floor(idx / size);

  // Never fill our own true eye
  if (scratch.isTrueEye(board, idx, color)) {
    return { score: -500, tag: '自陣の眼' };
  }

  let score = 0;
  let tag = '盤面の展開';
  let topWeight = 0;

  const setTag = (w, label) => {
    if (w > topWeight) {
      topWeight = w;
      tag = label;
    }
  };

  // 1. Inspect adjacent groups BEFORE placing
  let captureStones = 0;
  let putOppInAtariStones = 0;
  let saveAtariStones = 0;
  let adjOwnGroups = 0;
  let adjOppGroups = 0;
  let adjEmpty = 0;
  const seenGroups = [];

  for (let i = 0; i < nbs.length; i++) {
    const nb = nbs[i];
    const v = board[nb];
    if (v === EMPTY) {
      adjEmpty++;
    } else if (v === opp) {
      adjOppGroups++;
      const info = scratch.scanGroup(board, nb, 3);
      if (info.libCount === 1) {
        captureStones += info.stoneCount;
      } else if (info.libCount === 2) {
        putOppInAtariStones += info.stoneCount;
      }
    } else if (v === color) {
      adjOwnGroups++;
      const info = scratch.scanGroup(board, nb, 3);
      if (info.libCount === 1) {
        saveAtariStones += info.stoneCount;
      }
      seenGroups.push(info);
    }
  }

  // Simulate move on a tiny copy to inspect resulting liberties accurately
  const sim = new Uint8Array(board);
  const res = scratch.playFast(sim, idx, color, -1);
  if (!res.ok) return { score: -9999, tag: '着手不可' };

  const afterOwn = scratch.scanGroup(sim, idx, 4);

  // Capturing opponent stones
  if (res.captured > 0) {
    const val = 55 + res.captured * 32;
    score += val;
    setTag(val, res.captured >= 2 ? `相手の石を${res.captured}子取る` : '相手の石を取る');
  }

  // Saving own group from atari (only if resulting group actually gains >= 2 liberties!)
  if (saveAtariStones > 0) {
    if (afterOwn.libCount >= 2) {
      const val = 48 + saveAtariStones * 28;
      score += val;
      setTag(val, 'アタリの石を救う');
    } else if (res.captured === 0) {
      // Extending into self-atari / dead ladder
      score -= 45;
    }
  }

  // Self-atari penalty (unless capturing)
  if (afterOwn.libCount === 1 && res.captured === 0) {
    score -= 55 + afterOwn.stoneCount * 12;
  } else if (afterOwn.libCount === 2 && adjOppGroups > 0 && res.captured === 0) {
    score += 4;
  }

  // Putting opponent into atari
  if (putOppInAtariStones > 0 && afterOwn.libCount >= 2) {
    const val = 22 + putOppInAtariStones * 12;
    score += val;
    setTag(val, '相手をアタリにする');
  }

  // Connecting separated friendly groups / cutting opponent groups
  if (adjOwnGroups >= 2 && adjOppGroups >= 1) {
    const val = 24;
    score += val;
    setTag(val, '味方の石を連絡する');
  }
  if (adjOppGroups >= 2 && afterOwn.libCount >= 2) {
    const val = 22;
    score += val;
    setTag(val, '相手の石を分断する');
  }

  // Local 3x3 diagonal shape (hane, tiger's mouth, kosumi, keima feel)
  let diagOwn = 0;
  let diagOpp = 0;
  for (let i = 0; i < dgs.length; i++) {
    const v = board[dgs[i]];
    if (v === color) diagOwn++;
    else if (v === opp) diagOpp++;
  }

  // Hane (adjacent to enemy, diagonal to friendly)
  if (adjOppGroups >= 1 && diagOwn >= 1 && afterOwn.libCount >= 2) {
    score += 14;
    setTag(14, 'ハネ・攻めの形');
  }
  // Tiger's mouth / kosumi defense
  if (diagOwn >= 2 && adjOwnGroups === 0 && afterOwn.libCount >= 3) {
    score += 10;
    setTag(10, 'カケツギ・守りの好形');
  }
  // Penalize clunky empty triangles when not fighting
  if (adjOwnGroups >= 2 && diagOwn >= 1 && adjOppGroups === 0 && saveAtariStones === 0) {
    score -= 14;
  }

  // Local response bonus around last move
  if (lastMoveIdx >= 0) {
    const lx = lastMoveIdx % size;
    const ly = Math.floor(lastMoveIdx / size);
    const dist = Math.abs(x - lx) + Math.abs(y - ly);
    const cheb = Math.max(Math.abs(x - lx), Math.abs(y - ly));
    if (cheb === 1) {
      score += 16;
      setTag(16, '直前の手への応手');
    } else if (dist <= 3) {
      score += 9;
    }
  }

  // Opening / Fuseki & Line preference (3rd and 4th lines are golden in Go!)
  const distEdgeX = Math.min(x, size - 1 - x);
  const distEdgeY = Math.min(y, size - 1 - y);
  const minEdge = Math.min(distEdgeX, distEdgeY);
  const maxEdge = Math.max(distEdgeX, distEdgeY);

  if (moveCount < size * 2) {
    if (minEdge === 0 && res.captured === 0 && saveAtariStones === 0) {
      score -= 22; // Avoid 1st line in opening unless tactical capture/save
    } else if (minEdge === 1 && res.captured === 0 && saveAtariStones === 0) {
      score -= 8; // 2nd line usually too low early
    } else if (minEdge === 2 || minEdge === 3) {
      score += 12; // 3rd/4th line territory & influence
      setTag(12, '三線・四線の好点');
    }
    // Classic opening star / komoku points
    if (size === 9) {
      if ((x === 4 && y === 4) || ((x === 2 || x === 6) && (y === 2 || y === 6))) {
        score += 18;
        setTag(18, '星・天元の要点');
      } else if ((x === 2 || x === 6) && (y === 3 || y === 5) || (y === 2 || y === 6) && (x === 3 || x === 5)) {
        score += 13;
        setTag(13, '小目の布石');
      }
    } else if (size === 13) {
      if (((x === 3 || x === 9) && (y === 3 || y === 9)) || (x === 6 && y === 6)) {
        score += 18;
        setTag(18, '星の布石');
      } else if (((minEdge === 2 && maxEdge === 3) || (minEdge === 3 && maxEdge === 2)) && x !== 6 && y !== 6) {
        score += 15;
        setTag(15, '小目の布石');
      }
    } else {
      // 19x19
      if ((distEdgeX === 3 && distEdgeY === 3) || (distEdgeX === 2 && distEdgeY === 3) || (distEdgeX === 3 && distEdgeY === 2)) {
        score += 22;
        setTag(22, '隅の星・小目');
      } else if ((distEdgeX === 3 && distEdgeY === 9) || (distEdgeX === 9 && distEdgeY === 3)) {
        score += 14;
        setTag(14, '辺の星への展開');
      }
    }
  } else {
    // Mid/late game: slight penalty for 1st line unless capturing/connecting/endgame
    if (minEdge === 0 && adjOppGroups === 0 && res.captured === 0) {
      score -= 10;
    } else if (minEdge >= 1 && adjOppGroups > 0) {
      score += 6;
    }
  }

  // Avoid playing deeply inside already completely surrounded friendly or enemy regions with no nearby enemy/friend
  if (adjEmpty === nbs.length && diagOwn === 0 && diagOpp === 0 && moveCount >= 14) {
    // Isolated point far from action in midgame
    score -= 3;
  }

  return { score, tag };
}

/**
 * Compute all legal moves given GoGame state (including Superko check against positionKeys)
 */
function getLegalMoves(board, size, color, koPoint, positionKeys, scratch) {
  const moves = [];
  const total = size * size;
  for (let idx = 0; idx < total; idx++) {
    if (board[idx] !== EMPTY || idx === koPoint) continue;
    const sim = new Uint8Array(board);
    const res = scratch.playFast(sim, idx, color, koPoint);
    if (!res.ok) continue;
    if (positionKeys && positionKeys.has(boardToKey(sim))) continue;
    moves.push(idx);
  }
  return moves;
}

/**
 * Run a single fast tactical playout from `startBoard` with `startTurn`, `startKo`, `startLastMove`.
 * Updates `amaf` array (for RAVE) and optional `ownerSum`.
 * Returns score diff (blackArea - whiteArea - komi).
 */
function runPlayout(startBoard, startTurn, startKo, startLastMove, komi, scratch, ownerSum = null, recordAmaf = false) {
  const board = scratch.board;
  board.set(startBoard);
  const total = scratch.total;
  const size = scratch.size;
  const neighbors = scratch.neighbors;
  const diags = scratch.diags;
  const candidates = scratch.candidates;
  const amaf = scratch.amaf;
  if (recordAmaf) amaf.fill(0);

  let turn = startTurn;
  let koPoint = startKo;
  let lastMove = startLastMove;
  let consecutivePasses = 0;
  const maxSteps = Math.min(260, Math.floor(total * 2.1));

  for (let step = 0; step < maxSteps; step++) {
    let chosen = -1;
    const opp = opponentOf(turn);

    // 1. Tactical local response around `lastMove` (~72% chance)
    if (lastMove >= 0 && Math.random() < 0.72) {
      let localCount = 0;
      const lnbs = neighbors[lastMove];

      // Check immediate captures or atari saves adjacent to lastMove
      for (let i = 0; i < lnbs.length; i++) {
        const nb = lnbs[i];
        const v = board[nb];
        if (v === turn) {
          const info = scratch.scanGroup(board, nb, 2);
          if (info.libCount === 1 && info.firstLib !== koPoint) {
            candidates[localCount++] = info.firstLib;
          }
        } else if (v === opp) {
          const info = scratch.scanGroup(board, nb, 2);
          if (info.libCount === 1 && info.firstLib !== koPoint) {
            candidates[localCount++] = info.firstLib;
          }
        }
      }

      // Check if lastMove itself is in atari
      if (board[lastMove] === opp) {
        const lmInfo = scratch.scanGroup(board, lastMove, 2);
        if (lmInfo.libCount === 1 && lmInfo.firstLib !== koPoint) {
          candidates[localCount++] = lmInfo.firstLib;
        }
      }

      if (localCount > 0) {
        const pick = candidates[(Math.random() * localCount) | 0];
        if (board[pick] === EMPTY && !scratch.isTrueEye(board, pick, turn)) {
          const res = scratch.playFast(board, pick, turn, koPoint);
          if (res.ok) {
            chosen = pick;
            koPoint = res.nextKo;
          }
        }
      }

      // If no urgent atari move, try 3x3 local hane/connect around lastMove (~48% chance)
      if (chosen === -1 && Math.random() < 0.48) {
        let pCount = 0;
        for (let i = 0; i < lnbs.length; i++) {
          const nb = lnbs[i];
          if (board[nb] === EMPTY && nb !== koPoint) candidates[pCount++] = nb;
        }
        const ldgs = diags[lastMove];
        for (let i = 0; i < ldgs.length; i++) {
          const dg = ldgs[i];
          if (board[dg] === EMPTY && dg !== koPoint) candidates[pCount++] = dg;
        }
        if (pCount > 0) {
          // Try up to 3 random local points avoiding true eyes and self-atari
          for (let tries = 0; tries < 3; tries++) {
            const pick = candidates[(Math.random() * pCount) | 0];
            if (board[pick] === EMPTY && !scratch.isTrueEye(board, pick, turn) && !scratch.isBadSelfAtari(board, pick, turn)) {
              const res = scratch.playFast(board, pick, turn, koPoint);
              if (res.ok) {
                chosen = pick;
                koPoint = res.nextKo;
                break;
              }
            }
          }
        }
      }
    }

    // 2. Random legal non-eye move across the board
    if (chosen === -1) {
      let start = (Math.random() * total) | 0;
      let fallbackSelfAtari = -1;

      for (let offset = 0; offset < total; offset++) {
        const idx = (start + offset) % total;
        if (board[idx] !== EMPTY || idx === koPoint) continue;
        if (scratch.isTrueEye(board, idx, turn)) continue;
        if (scratch.isBadSelfAtari(board, idx, turn)) {
          if (fallbackSelfAtari === -1) fallbackSelfAtari = idx;
          continue;
        }
        const res = scratch.playFast(board, idx, turn, koPoint);
        if (res.ok) {
          chosen = idx;
          koPoint = res.nextKo;
          break;
        }
      }

      // Only play self-atari if no other move exists and rarely
      if (chosen === -1 && fallbackSelfAtari !== -1 && Math.random() < 0.12) {
        const res = scratch.playFast(board, fallbackSelfAtari, turn, koPoint);
        if (res.ok) {
          chosen = fallbackSelfAtari;
          koPoint = res.nextKo;
        }
      }
    }

    if (chosen === -1) {
      consecutivePasses++;
      koPoint = -1;
      lastMove = -1;
      if (consecutivePasses >= 2) break;
    } else {
      consecutivePasses = 0;
      lastMove = chosen;
      if (recordAmaf && amaf[chosen] === 0) {
        amaf[chosen] = turn;
      }
    }

    turn = opp;
  }

  return scratch.scorePlayout(board, komi, ownerSum);
}

/**
 * MCTS Node for UCT + RAVE
 */
class MCTSNode {
  constructor(moveIdx, color, parent, prior = 0.5) {
    this.moveIdx = moveIdx; // -1 for pass or root
    this.color = color; // Color that MADE this move
    this.parent = parent;
    this.prior = prior; // 0..1 normalized heuristic prior
    this.visits = 0;
    this.wins = 0;
    this.amafVisits = 0;
    this.amafWins = 0;
    this.children = null;
  }
}

/**
 * Run UCT + RAVE MCTS from current position
 */
function runMCTS({
  board,
  size,
  color,
  koPoint,
  lastMoveIdx,
  komi,
  moveCount,
  positionKeys,
  maxPlayouts,
  timeBudgetMs,
  maxRootCandidates
}) {
  const scratch = new PlayoutScratch(size);
  const legal = getLegalMoves(board, size, color, koPoint, positionKeys, scratch);

  // Score all legal moves with heuristic to set smart priors & prune large boards
  const scored = [];
  for (let i = 0; i < legal.length; i++) {
    const idx = legal[i];
    const ev = evaluateMoveHeuristic(board, size, idx, color, lastMoveIdx, moveCount, scratch);
    if (ev.score <= -400) continue; // Skip own true eyes
    scored.push({ idx, score: ev.score, tag: ev.tag });
  }

  if (scored.length === 0) {
    return {
      bestMove: -1,
      pass: true,
      winRate: 0.5,
      playouts: 0,
      ownership: null,
      candidates: []
    };
  }

  scored.sort((a, b) => b.score - a.score);
  const rootPool = scored.slice(0, maxRootCandidates);

  // Normalize heuristic scores to [0.15, 0.90] priors
  const maxS = rootPool[0].score;
  const minS = rootPool[rootPool.length - 1].score;
  const span = Math.max(1, maxS - minS);

  const root = new MCTSNode(-1, opponentOf(color), null, 0.5);
  root.children = rootPool.map(item => {
    const norm = (item.score - minS) / span;
    const prior = 0.18 + norm * 0.72;
    const node = new MCTSNode(item.idx, color, root, prior);
    node.tag = item.tag;
    node.heuristic = item.score;
    return node;
  });

  // Also include PASS as a child candidate in mid/late game so MCTS can naturally choose to pass!
  if (moveCount >= Math.floor(size * 1.6)) {
    const passNode = new MCTSNode(-1, color, root, 0.25);
    passNode.tag = '終局判断（パス）';
    passNode.heuristic = 0;
    root.children.push(passNode);
  }

  const ownerSum = new Float32Array(size * size);
  const startTime = Date.now();
  const raveK = size === 9 ? 140 : 220;
  const exploreC = 0.72;
  const priorWeight = size === 9 ? 8 : 14;

  let playouts = 0;
  const simBoard = new Uint8Array(size * size);

  while (playouts < maxPlayouts) {
    if ((playouts & 31) === 0 && playouts > 0 && Date.now() - startTime >= timeBudgetMs) {
      break;
    }

    // 1. Selection from root (2-ply tree on root -> child -> grandchild for strong tactical reading!)
    simBoard.set(board);
    let node = root;
    let curTurn = color;
    let curKo = koPoint;
    let curLast = lastMoveIdx;
    const path = [root];

    while (node.children && node.children.length > 0) {
      let bestChild = null;
      let bestVal = -1e9;
      const logParent = Math.log(node.visits + 1);

      for (let i = 0; i < node.children.length; i++) {
        const ch = node.children[i];
        const v = ch.visits;
        const winRate = (ch.wins + ch.prior * priorWeight) / (v + priorWeight);
        const uct = exploreC * Math.sqrt(logParent / (v + 1));

        let val;
        if (ch.amafVisits > 0) {
          const amafRate = ch.amafWins / ch.amafVisits;
          const beta = Math.sqrt(raveK / (3 * v + raveK));
          val = (1 - beta) * winRate + beta * amafRate + uct;
        } else {
          val = winRate + uct;
        }

        if (val > bestVal) {
          bestVal = val;
          bestChild = ch;
        }
      }

      if (!bestChild) break;
      node = bestChild;
      path.push(node);

      if (node.moveIdx >= 0) {
        const res = scratch.playFast(simBoard, node.moveIdx, curTurn, curKo);
        if (!res.ok) {
          node.visits += 10000;
          node.wins = 0;
          break;
        }
        curKo = res.nextKo;
        curLast = node.moveIdx;
      } else {
        curKo = -1;
        curLast = -1;
      }
      curTurn = opponentOf(curTurn);

      // Expand 2nd ply lazily once a root child reaches 18 visits (huge tactical boost!)
      if (path.length === 2 && node.visits === 18 && !node.children) {
        const childLegal = [];
        const nbs = scratch.neighbors;
        // Focus 2nd ply on local responses + top board moves
        const seen = new Uint8Array(size * size);
        if (curLast >= 0) {
          const lx = curLast % size;
          const ly = Math.floor(curLast / size);
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const nx = lx + dx;
              const ny = ly + dy;
              if (nx >= 0 && ny >= 0 && nx < size && ny < size) {
                const nIdx = ny * size + nx;
                if (simBoard[nIdx] === EMPTY && nIdx !== curKo && !scratch.isTrueEye(simBoard, nIdx, curTurn)) {
                  seen[nIdx] = 1;
                  childLegal.push(nIdx);
                }
              }
            }
          }
        }
        // Add a few global root candidates that are still empty
        for (let k = 0; k < Math.min(12, rootPool.length); k++) {
          const gIdx = rootPool[k].idx;
          if (!seen[gIdx] && simBoard[gIdx] === EMPTY && gIdx !== curKo && !scratch.isTrueEye(simBoard, gIdx, curTurn)) {
            seen[gIdx] = 1;
            childLegal.push(gIdx);
          }
        }
        if (childLegal.length > 0) {
          const expanded = [];
          for (let k = 0; k < childLegal.length; k++) {
            const cIdx = childLegal[k];
            const testB = new Uint8Array(simBoard);
            if (scratch.playFast(testB, cIdx, curTurn, curKo).ok) {
              expanded.push(new MCTSNode(cIdx, curTurn, node, 0.5));
            }
          }
          if (expanded.length > 0) {
            node.children = expanded;
          }
        }
      }
    }

    // 2. Playout
    const diff = runPlayout(simBoard, curTurn, curKo, curLast, komi, scratch, ownerSum, true);
    const blackWon = diff > 0;
    playouts++;

    // 3. Backpropagation + RAVE update
    for (let i = 0; i < path.length; i++) {
      const pNode = path[i];
      pNode.visits++;
      const nodeWon = (pNode.color === BLACK) ? blackWon : !blackWon;
      if (nodeWon) pNode.wins++;

      // Update AMAF stats for siblings of child
      if (pNode.children) {
        const childColor = opponentOf(pNode.color);
        const childWon = (childColor === BLACK) ? blackWon : !blackWon;
        const amaf = scratch.amaf;
        for (let j = 0; j < pNode.children.length; j++) {
          const ch = pNode.children[j];
          if (ch.moveIdx >= 0 && amaf[ch.moveIdx] === childColor) {
            ch.amafVisits++;
            if (childWon) ch.amafWins++;
          }
        }
      }
    }
  }

  // Pick best move by highest visit count (most robust in MCTS!)
  const sortedChildren = [...root.children].sort((a, b) => {
    if (b.visits !== a.visits) return b.visits - a.visits;
    return (b.wins / (b.visits || 1)) - (a.wins / (a.visits || 1));
  });

  const best = sortedChildren[0];
  const bestWinRate = best.visits > 0 ? best.wins / best.visits : 0.5;

  // Compute average ownership map in [-1, 1]
  const ownership = new Float32Array(size * size);
  if (playouts > 0) {
    for (let i = 0; i < ownership.length; i++) {
      ownership[i] = ownerSum[i] / playouts;
    }
  }

  // Smart pass override: if opponent just passed and best board move doesn't clearly beat passing
  const passChild = root.children.find(c => c.moveIdx === -1);
  let finalNode = best;
  if (lastMoveIdx === -1 && moveCount >= Math.floor(size * 1.5) && passChild && passChild.visits > 0) {
    const passRate = passChild.wins / passChild.visits;
    if (passRate >= bestWinRate - 0.03 && (passRate > 0.58 || bestWinRate < 0.08)) {
      finalNode = passChild;
    }
  }

  return {
    bestMove: finalNode.moveIdx,
    pass: finalNode.moveIdx === -1,
    winRate: finalNode.visits > 0 ? finalNode.wins / finalNode.visits : bestWinRate,
    tag: finalNode.tag || '最善候補',
    playouts,
    ownership,
    candidates: sortedChildren.slice(0, 5).map(c => ({
      idx: c.moveIdx,
      x: c.moveIdx >= 0 ? c.moveIdx % size : -1,
      y: c.moveIdx >= 0 ? Math.floor(c.moveIdx / size) : -1,
      pass: c.moveIdx === -1,
      visits: c.visits,
      winRate: c.visits > 0 ? c.wins / c.visits : 0.5,
      tag: c.tag || ''
    }))
  };
}

/**
 * Choose CPU move based on difficulty level (1..4)
 */
export function chooseMove(state) {
  const {
    board,
    size,
    turn,
    koPoint = -1,
    lastMoveIdx = -1,
    komi = 6.5,
    moveCount = 0,
    positionKeys = null,
    level = 3,
    opponentPassed = false
  } = state;

  const boardArr = board instanceof Uint8Array ? board : Uint8Array.from(board);
  const keySet = positionKeys instanceof Set ? positionKeys : (Array.isArray(positionKeys) ? new Set(positionKeys) : null);
  const scratch = new PlayoutScratch(size);

  const legal = getLegalMoves(boardArr, size, turn, koPoint, keySet, scratch);
  if (legal.length === 0) {
    return { pass: true, x: -1, y: -1, winRate: 0.5, reason: '着手可能な点がありません' };
  }

  // Filter out own true eyes
  const playable = [];
  for (let i = 0; i < legal.length; i++) {
    const idx = legal[i];
    if (!scratch.isTrueEye(boardArr, idx, turn)) {
      playable.push(idx);
    }
  }
  if (playable.length === 0) {
    return { pass: true, x: -1, y: -1, winRate: 0.5, reason: '打つべき場所がないためパス' };
  }

  // If opponent just passed in late game and we have very few/no meaningful moves left
  if (opponentPassed && moveCount >= Math.floor(size * size * 0.45)) {
    const est = estimatePosition({
      board: boardArr,
      size,
      turn,
      koPoint,
      lastMoveIdx: -1,
      komi,
      playouts: 90
    });
    const myLead = turn === BLACK ? est.estimatedLead : -est.estimatedLead;
    // Check if there are any remaining high-value contested points
    let contested = 0;
    for (let i = 0; i < boardArr.length; i++) {
      if (boardArr[i] === EMPTY && Math.abs(est.ownership[i]) < 0.55) contested++;
    }
    if (contested <= Math.max(2, Math.floor(size * 0.3)) && (myLead > 1.5 || myLead < -25)) {
      return {
        pass: true,
        x: -1,
        y: -1,
        winRate: turn === BLACK ? est.blackWinRate : 1 - est.blackWinRate,
        reason: '境界が確定しているためパス（終局合意）',
        ownership: est.ownership
      };
    }
  }

  // Level 1: 入門 — Light tactical awareness + generous randomness so beginners have fun
  if (level === 1) {
    const scored = playable.map(idx => {
      const ev = evaluateMoveHeuristic(boardArr, size, idx, turn, lastMoveIdx, moveCount, scratch);
      return { idx, score: ev.score + (Math.random() * 44 - 22), tag: ev.tag };
    });
    scored.sort((a, b) => b.score - a.score);

    // If opponent passed and top move is weak, pass
    if (opponentPassed && moveCount >= size * 2 && scored[0].score < 6) {
      return { pass: true, x: -1, y: -1, winRate: 0.5, reason: '終局と判断してパス' };
    }

    const poolSize = Math.min(scored.length, 6);
    const pick = scored[(Math.random() * poolSize) | 0];
    return {
      pass: false,
      x: pick.idx % size,
      y: Math.floor(pick.idx / size),
      winRate: 0.5,
      reason: pick.tag
    };
  }

  // Level 2: 初級 — Solid heuristic evaluator + quick local reading
  if (level === 2) {
    const scored = playable.map(idx => {
      const ev = evaluateMoveHeuristic(boardArr, size, idx, turn, lastMoveIdx, moveCount, scratch);
      return { idx, score: ev.score + (Math.random() * 12 - 6), tag: ev.tag };
    });
    scored.sort((a, b) => b.score - a.score);

    if (opponentPassed && moveCount >= size * 2 && scored[0].score < 4) {
      return { pass: true, x: -1, y: -1, winRate: 0.5, reason: '終局と判断してパス' };
    }

    // Light MCTS tie-break among top 8 moves on 9x9/13x13
    const res = runMCTS({
      board: boardArr,
      size,
      color: turn,
      koPoint,
      lastMoveIdx: opponentPassed ? -1 : lastMoveIdx,
      komi,
      moveCount,
      positionKeys: keySet,
      maxPlayouts: size === 9 ? 160 : (size === 13 ? 110 : 80),
      timeBudgetMs: 260,
      maxRootCandidates: 10
    });
    if (res.pass) {
      return { pass: true, x: -1, y: -1, winRate: res.winRate, reason: '終局判断（パス）', ownership: res.ownership };
    }
    return {
      pass: false,
      x: res.bestMove % size,
      y: Math.floor(res.bestMove / size),
      winRate: res.winRate,
      reason: res.tag,
      ownership: res.ownership
    };
  }

  // Level 3: 中級 — UCT + RAVE MCTS
  if (level === 3) {
    const maxPlayouts = size === 9 ? 900 : (size === 13 ? 700 : 580);
    const timeBudgetMs = size === 9 ? 680 : (size === 13 ? 820 : 950);
    const maxRootCandidates = size === 9 ? 38 : (size === 13 ? 36 : 32);

    const res = runMCTS({
      board: boardArr,
      size,
      color: turn,
      koPoint,
      lastMoveIdx: opponentPassed ? -1 : lastMoveIdx,
      komi,
      moveCount,
      positionKeys: keySet,
      maxPlayouts,
      timeBudgetMs,
      maxRootCandidates
    });
    if (res.pass) {
      return { pass: true, x: -1, y: -1, winRate: res.winRate, reason: '終局判断（パス）', ownership: res.ownership };
    }
    return {
      pass: false,
      x: res.bestMove % size,
      y: Math.floor(res.bestMove / size),
      winRate: res.winRate,
      reason: res.tag,
      playouts: res.playouts,
      ownership: res.ownership,
      candidates: res.candidates
    };
  }

  // Level 4: 上級 — Deep UCT + RAVE MCTS with focused tactical tree
  const maxPlayouts = size === 9 ? 2800 : (size === 13 ? 1800 : 1400);
  const timeBudgetMs = size === 9 ? 1250 : (size === 13 ? 1400 : 1550);
  const maxRootCandidates = size === 9 ? 46 : (size === 13 ? 42 : 36);

  const res = runMCTS({
    board: boardArr,
    size,
    color: turn,
    koPoint,
    lastMoveIdx: opponentPassed ? -1 : lastMoveIdx,
    komi,
    moveCount,
    positionKeys: keySet,
    maxPlayouts,
    timeBudgetMs,
    maxRootCandidates
  });
  if (res.pass) {
    return { pass: true, x: -1, y: -1, winRate: res.winRate, reason: '終局判断（パス）', ownership: res.ownership };
  }
  return {
    pass: false,
    x: res.bestMove % size,
    y: Math.floor(res.bestMove / size),
    winRate: res.winRate,
    reason: res.tag,
    playouts: res.playouts,
    ownership: res.ownership,
    candidates: res.candidates
  };
}

/**
 * Estimate live territory ownership, win rate, point lead, and dead stones (for scoring phase)
 */
export function estimatePosition(state) {
  const {
    board,
    size,
    turn = BLACK,
    koPoint = -1,
    lastMoveIdx = -1,
    komi = 6.5,
    playouts = 180
  } = state;

  const boardArr = board instanceof Uint8Array ? board : Uint8Array.from(board);
  const scratch = new PlayoutScratch(size);
  const ownerSum = new Float32Array(size * size);
  let blackWins = 0;
  let leadSum = 0;

  for (let i = 0; i < playouts; i++) {
    const diff = runPlayout(boardArr, turn, koPoint, lastMoveIdx, komi, scratch, ownerSum, false);
    if (diff > 0) blackWins++;
    leadSum += diff;
  }

  const ownership = new Float32Array(size * size);
  for (let i = 0; i < ownership.length; i++) {
    ownership[i] = ownerSum[i] / playouts;
  }

  // Detect probable dead stone groups (group average ownership strongly belongs to opponent)
  const visited = new Uint8Array(size * size);
  const deadStones = [];
  const neighbors = scratch.neighbors;

  for (let i = 0; i < boardArr.length; i++) {
    const color = boardArr[i];
    if (color === EMPTY || visited[i]) continue;
    // Collect group
    const stack = [i];
    const group = [];
    visited[i] = 1;
    let sum = 0;
    while (stack.length > 0) {
      const cur = stack.pop();
      group.push(cur);
      sum += ownership[cur];
      const nbs = neighbors[cur];
      for (let k = 0; k < nbs.length; k++) {
        const nb = nbs[k];
        if (boardArr[nb] === color && !visited[nb]) {
          visited[nb] = 1;
          stack.push(nb);
        }
      }
    }
    const avg = sum / group.length;
    // If Black group has avg ownership < -0.35 or White group has avg ownership > +0.35, mark dead
    if ((color === BLACK && avg < -0.35) || (color === WHITE && avg > 0.35)) {
      for (const s of group) deadStones.push(s);
    }
  }

  return {
    ownership,
    blackWinRate: blackWins / playouts,
    estimatedLead: Math.round((leadSum / playouts) * 2) / 2,
    deadStones
  };
}

/**
 * Compute an AI Hint for the human player with strategic Japanese comment
 */
export function getHint(state) {
  const result = chooseMove({
    ...state,
    level: state.size === 19 ? 3 : 4
  });
  return {
    pass: result.pass,
    x: result.x,
    y: result.y,
    winRate: result.winRate,
    reason: result.reason || 'バランスの良い有力手',
    candidates: result.candidates || []
  };
}
