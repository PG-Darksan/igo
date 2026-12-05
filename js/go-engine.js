/**
 * 幽玄囲碁 — 本格囲碁ルールエンジン (9路・13路・19路盤対応)
 * - 呼吸点・連(グループ)探索、石の捕獲(アゲハマ)
 * - 自殺手の禁止、コウ(Ko)およびスーパーコウ(同形反復)の禁止
 * - 置き石(2子〜9子)、コミ、パス・連続パス終局
 * - 日本ルール（地＋アゲハマ＋死石＋コミ）＆中国ルール（盤上生石＋地＋コミ）計算
 * - SGF形式棋譜エクスポート
 */

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

export function opponentOf(color) {
  return color === BLACK ? WHITE : BLACK;
}

const COORD_LETTERS = 'ABCDEFGHJKLMNOPQRST'; // 'I' is omitted in Go notation

export function coordToLabel(x, y, size) {
  if (x < 0 || y < 0) return 'パス';
  return `${COORD_LETTERS[x]}${size - y}`;
}

export function getStarPoints(size) {
  if (size === 9) {
    return [
      [2, 2], [6, 2],
      [4, 4],
      [2, 6], [6, 6]
    ];
  }
  if (size === 13) {
    return [
      [3, 3], [9, 3],
      [6, 6],
      [3, 9], [9, 9]
    ];
  }
  // 19x19
  return [
    [3, 3], [9, 3], [15, 3],
    [3, 9], [9, 9], [15, 9],
    [3, 15], [9, 15], [15, 15]
  ];
}

export function getHandicapPoints(size, handicap) {
  const h = Math.max(0, Math.min(9, Number(handicap) || 0));
  if (h < 2) return [];
  if (size === 9) {
    const pts = [[6, 2], [2, 6], [6, 6], [2, 2], [4, 4]];
    return pts.slice(0, Math.min(h, 5));
  }
  if (size === 13) {
    const pts = [
      [9, 3], [3, 9], [9, 9], [3, 3],
      [6, 6], [3, 6], [9, 6], [6, 3], [6, 9]
    ];
    if (h === 6) return [[9, 3], [3, 9], [9, 9], [3, 3], [3, 6], [9, 6]];
    if (h === 8) return [[9, 3], [3, 9], [9, 9], [3, 3], [3, 6], [9, 6], [6, 3], [6, 9]];
    return pts.slice(0, h);
  }
  // 19x19 standard traditional handicap order
  const order = {
    2: [[15, 3], [3, 15]],
    3: [[15, 3], [3, 15], [15, 15]],
    4: [[15, 3], [3, 15], [15, 15], [3, 3]],
    5: [[15, 3], [3, 15], [15, 15], [3, 3], [9, 9]],
    6: [[15, 3], [3, 15], [15, 15], [3, 3], [3, 9], [15, 9]],
    7: [[15, 3], [3, 15], [15, 15], [3, 3], [3, 9], [15, 9], [9, 9]],
    8: [[15, 3], [3, 15], [15, 15], [3, 3], [3, 9], [15, 9], [9, 3], [9, 15]],
    9: [[15, 3], [3, 15], [15, 15], [3, 3], [3, 9], [15, 9], [9, 3], [9, 15], [9, 9]]
  };
  return order[h] || [];
}

// Precompute orthogonal neighbor tables per board size
const neighborCache = new Map();

export function getNeighborTable(size) {
  if (neighborCache.has(size)) return neighborCache.get(size);
  const total = size * size;
  const table = new Array(total);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const list = [];
      if (x > 0) list.push(idx - 1);
      if (x < size - 1) list.push(idx + 1);
      if (y > 0) list.push(idx - size);
      if (y < size - 1) list.push(idx + size);
      table[idx] = Int16Array.from(list);
    }
  }
  neighborCache.set(size, table);
  return table;
}

export function boardToKey(board) {
  let out = '';
  for (let i = 0; i < board.length; i++) {
    out += board[i];
  }
  return out;
}

/**
 * Inspect connected group at `startIdx`
 * Returns { color, stones: number[], liberties: number[] }
 */
export function inspectGroup(board, size, startIdx) {
  const color = board[startIdx];
  if (color === EMPTY) return { color: EMPTY, stones: [], liberties: [] };

  const neighbors = getNeighborTable(size);
  const visited = new Uint8Array(board.length);
  const libSeen = new Uint8Array(board.length);
  const stones = [];
  const liberties = [];
  const stack = [startIdx];
  visited[startIdx] = 1;

  while (stack.length > 0) {
    const cur = stack.pop();
    stones.push(cur);
    const nbs = neighbors[cur];
    for (let i = 0; i < nbs.length; i++) {
      const nb = nbs[i];
      const v = board[nb];
      if (v === EMPTY) {
        if (!libSeen[nb]) {
          libSeen[nb] = 1;
          liberties.push(nb);
        }
      } else if (v === color && !visited[nb]) {
        visited[nb] = 1;
        stack.push(nb);
      }
    }
  }
  return { color, stones, liberties };
}

/**
 * Find all groups currently in atari (1 liberty) on the board
 */
export function findAtariGroups(board, size) {
  const visited = new Uint8Array(board.length);
  const result = [];
  for (let i = 0; i < board.length; i++) {
    if (board[i] !== EMPTY && !visited[i]) {
      const group = inspectGroup(board, size, i);
      for (const s of group.stones) visited[s] = 1;
      if (group.liberties.length === 1) {
        result.push(group);
      }
    }
  }
  return result;
}

/**
 * Stateful Go Game Controller
 */
export class GoGame {
  constructor(options = {}) {
    this.size = [9, 13, 19].includes(options.size) ? options.size : 9;
    this.handicap = Math.max(0, Math.min(this.size === 9 ? 5 : 9, Number(options.handicap) || 0));
    this.komi = typeof options.komi === 'number'
      ? options.komi
      : (this.handicap >= 2 ? 0.5 : 6.5);
    this.reset();
  }

  reset(options = null) {
    if (options) {
      if ([9, 13, 19].includes(options.size)) this.size = options.size;
      if (options.handicap !== undefined) {
        const maxH = this.size === 9 ? 5 : 9;
        this.handicap = Math.max(0, Math.min(maxH, Number(options.handicap) || 0));
      }
      if (typeof options.komi === 'number') {
        this.komi = options.komi;
      }
    }

    this.board = new Uint8Array(this.size * this.size);
    this.captures = { [BLACK]: 0, [WHITE]: 0 };
    this.handicapStones = [];

    if (this.handicap >= 2) {
      const pts = getHandicapPoints(this.size, this.handicap);
      for (const [x, y] of pts) {
        this.board[y * this.size + x] = BLACK;
        this.handicapStones.push({ x, y });
      }
      this.turn = WHITE;
    } else {
      this.turn = BLACK;
    }

    this.consecutivePasses = 0;
    this.phase = 'playing'; // 'playing' | 'scoring' | 'finished'
    this.result = null;
    this.koPoint = -1; // Direct simple Ko forbidden index (if any)
    this.lastMove = null; // { color, x, y, pass, capturedIndices, moveNumber }
    this.moves = []; // Full move list
    this.positionKeys = new Set([boardToKey(this.board)]);
    this.snapshots = [this._captureSnapshot()];
    this.deadStones = new Set(); // Used in scoring phase
  }

  _captureSnapshot() {
    return {
      board: new Uint8Array(this.board),
      turn: this.turn,
      captures: { [BLACK]: this.captures[BLACK], [WHITE]: this.captures[WHITE] },
      consecutivePasses: this.consecutivePasses,
      koPoint: this.koPoint,
      lastMove: this.lastMove ? { ...this.lastMove } : null,
      positionKey: boardToKey(this.board)
    };
  }

  indexOf(x, y) {
    return y * this.size + x;
  }

  coordsOf(idx) {
    return { x: idx % this.size, y: Math.floor(idx / this.size) };
  }

  get(x, y) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return -1;
    return this.board[y * this.size + x];
  }

  /**
   * Check whether playing at (x, y) is legal for `color` (defaults to current turn).
   * Returns { legal: boolean, reason?: string, code?: string, nextBoard?: Uint8Array, captured?: number[], nextKo?: number }
   */
  checkMove(x, y, color = this.turn) {
    if (this.phase !== 'playing') {
      return { legal: false, code: 'not_playing', reason: '現在は着手できません' };
    }
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) {
      return { legal: false, code: 'out_of_bounds', reason: '盤外です' };
    }
    const idx = y * this.size + x;
    if (this.board[idx] !== EMPTY) {
      return { legal: false, code: 'occupied', reason: 'すでに石が置かれています' };
    }

    const nextBoard = new Uint8Array(this.board);
    nextBoard[idx] = color;
    const opp = opponentOf(color);
    const neighbors = getNeighborTable(this.size);
    const nbs = neighbors[idx];
    const captured = [];
    const checkedOpp = new Uint8Array(nextBoard.length);

    for (let i = 0; i < nbs.length; i++) {
      const nb = nbs[i];
      if (nextBoard[nb] === opp && !checkedOpp[nb]) {
        const group = inspectGroup(nextBoard, this.size, nb);
        for (const s of group.stones) checkedOpp[s] = 1;
        if (group.liberties.length === 0) {
          for (const s of group.stones) {
            nextBoard[s] = EMPTY;
            captured.push(s);
          }
        }
      }
    }

    // Suicide check
    const ownGroup = inspectGroup(nextBoard, this.size, idx);
    if (ownGroup.liberties.length === 0) {
      return {
        legal: false,
        code: 'suicide',
        reason: '自殺手（呼吸点が0になる手）のため着手できません'
      };
    }

    // Ko / Superko check
    const nextKey = boardToKey(nextBoard);
    if (this.snapshots.length >= 2 && nextKey === this.snapshots[this.snapshots.length - 2].positionKey) {
      return {
        legal: false,
        code: 'ko',
        reason: 'コウのため、直後に取り返すことはできません'
      };
    }
    if (this.positionKeys.has(nextKey)) {
      return {
        legal: false,
        code: 'superko',
        reason: '同形反復（スーパーコウ）のため着手できません'
      };
    }

    // Determine simple Ko point for next turn (1 stone captured & single stone with 1 liberty)
    let nextKo = -1;
    if (captured.length === 1 && ownGroup.stones.length === 1 && ownGroup.liberties.length === 1) {
      nextKo = captured[0];
    }

    return {
      legal: true,
      nextBoard,
      captured,
      nextKo,
      nextKey
    };
  }

  play(x, y) {
    const color = this.turn;
    const check = this.checkMove(x, y, color);
    if (!check.legal) return { ok: false, ...check };

    this.board = check.nextBoard;
    this.captures[color] += check.captured.length;
    this.consecutivePasses = 0;
    this.koPoint = check.nextKo;

    const moveRecord = {
      moveNumber: this.moves.length + 1,
      color,
      x,
      y,
      pass: false,
      capturedCount: check.captured.length,
      capturedIndices: check.captured
    };
    this.moves.push(moveRecord);
    this.lastMove = moveRecord;
    this.turn = opponentOf(color);
    this.positionKeys.add(check.nextKey);
    this.snapshots.push(this._captureSnapshot());

    return { ok: true, move: moveRecord };
  }

  pass() {
    if (this.phase !== 'playing') {
      return { ok: false, reason: '現在はパスできません' };
    }
    const color = this.turn;
    this.consecutivePasses += 1;
    this.koPoint = -1;

    const moveRecord = {
      moveNumber: this.moves.length + 1,
      color,
      x: -1,
      y: -1,
      pass: true,
      capturedCount: 0,
      capturedIndices: []
    };
    this.moves.push(moveRecord);
    this.lastMove = moveRecord;
    this.turn = opponentOf(color);
    this.snapshots.push(this._captureSnapshot());

    const enteredScoring = this.consecutivePasses >= 2;
    if (enteredScoring) {
      this.phase = 'scoring';
      this.deadStones.clear();
    }

    return { ok: true, move: moveRecord, enteredScoring };
  }

  resign(color = this.turn) {
    if (this.phase === 'finished') return { ok: false };
    const winner = opponentOf(color);
    this.phase = 'finished';
    this.result = {
      winner,
      byResign: true,
      resignedBy: color,
      margin: 0,
      summary: winner === BLACK ? '黒の中押し勝ち' : '白の中押し勝ち',
      sgfResult: winner === BLACK ? 'B+R' : 'W+R'
    };
    return { ok: true, result: this.result };
  }

  /**
   * Resume playing from scoring phase (e.g. if user disagrees with territory status)
   */
  resumeFromScoring() {
    if (this.phase !== 'scoring') return false;
    this.phase = 'playing';
    this.consecutivePasses = 0;
    this.deadStones.clear();
    return true;
  }

  /**
   * Undo N moves (typically 1 or 2). Rebuilds positionKeys cleanly.
   */
  undo(steps = 1) {
    if (this.moves.length === 0) return false;
    const count = Math.min(steps, this.moves.length);
    for (let i = 0; i < count; i++) {
      this.moves.pop();
      this.snapshots.pop();
    }
    const snap = this.snapshots[this.snapshots.length - 1];
    this.board = new Uint8Array(snap.board);
    this.turn = snap.turn;
    this.captures = { [BLACK]: snap.captures[BLACK], [WHITE]: snap.captures[WHITE] };
    this.consecutivePasses = snap.consecutivePasses;
    this.koPoint = snap.koPoint;
    this.lastMove = snap.lastMove ? { ...snap.lastMove } : null;
    this.phase = 'playing';
    this.result = null;
    this.deadStones.clear();

    this.positionKeys = new Set();
    for (const s of this.snapshots) {
      this.positionKeys.add(s.positionKey);
    }
    return true;
  }

  /**
   * Toggle an entire connected stone group as dead/alive during scoring phase
   */
  toggleDeadGroup(x, y) {
    if (this.phase !== 'scoring') return false;
    const idx = this.indexOf(x, y);
    if (this.board[idx] === EMPTY) return false;
    const group = inspectGroup(this.board, this.size, idx);
    const currentlyDead = this.deadStones.has(idx);
    for (const s of group.stones) {
      if (currentlyDead) this.deadStones.delete(s);
      else this.deadStones.add(s);
    }
    return true;
  }

  setDeadStones(indices) {
    this.deadStones = new Set(indices);
  }

  /**
   * Compute both Japanese (Territory) and Chinese (Area) score given current `deadStones`
   */
  calculateScore(deadSet = this.deadStones) {
    const size = this.size;
    const total = size * size;
    const effective = new Uint8Array(this.board);
    let deadBlack = 0;
    let deadWhite = 0;

    for (const idx of deadSet) {
      if (effective[idx] === BLACK) {
        deadBlack++;
        effective[idx] = EMPTY;
      } else if (effective[idx] === WHITE) {
        deadWhite++;
        effective[idx] = EMPTY;
      }
    }

    const territoryMap = new Uint8Array(total); // 0 neutral/stone, 1 black territory, 2 white territory
    const visited = new Uint8Array(total);
    const neighbors = getNeighborTable(size);

    let blackTerritory = 0;
    let whiteTerritory = 0;
    let blackAliveStones = 0;
    let whiteAliveStones = 0;

    for (let i = 0; i < total; i++) {
      if (effective[i] === BLACK) blackAliveStones++;
      else if (effective[i] === WHITE) whiteAliveStones++;
    }

    for (let i = 0; i < total; i++) {
      if (effective[i] !== EMPTY || visited[i]) continue;
      const region = [];
      const stack = [i];
      visited[i] = 1;
      let touchesBlack = false;
      let touchesWhite = false;

      while (stack.length > 0) {
        const cur = stack.pop();
        region.push(cur);
        const nbs = neighbors[cur];
        for (let k = 0; k < nbs.length; k++) {
          const nb = nbs[k];
          const v = effective[nb];
          if (v === EMPTY) {
            if (!visited[nb]) {
              visited[nb] = 1;
              stack.push(nb);
            }
          } else if (v === BLACK) {
            touchesBlack = true;
          } else if (v === WHITE) {
            touchesWhite = true;
          }
        }
      }

      if (touchesBlack && !touchesWhite) {
        blackTerritory += region.length;
        for (const p of region) territoryMap[p] = BLACK;
      } else if (touchesWhite && !touchesBlack) {
        whiteTerritory += region.length;
        for (const p of region) territoryMap[p] = WHITE;
      }
    }

    // Japanese scoring: territory + captures + opponent dead stones removed (+ komi for White)
    const jpBlack = blackTerritory + this.captures[BLACK] + deadWhite;
    const jpWhite = whiteTerritory + this.captures[WHITE] + deadBlack + this.komi;
    const jpDiff = jpBlack - jpWhite;

    // Chinese area scoring: alive stones + territory (+ komi for White)
    const cnBlack = blackAliveStones + blackTerritory;
    const cnWhite = whiteAliveStones + whiteTerritory + this.komi;
    const cnDiff = cnBlack - cnWhite;

    const winner = jpDiff > 0 ? BLACK : (jpDiff < 0 ? WHITE : EMPTY);
    const margin = Math.abs(jpDiff);

    return {
      territoryMap,
      deadBlack,
      deadWhite,
      japanese: {
        blackTerritory,
        whiteTerritory,
        blackCaptures: this.captures[BLACK],
        whiteCaptures: this.captures[WHITE],
        blackDeadBonus: deadWhite,
        whiteDeadBonus: deadBlack,
        komi: this.komi,
        blackTotal: jpBlack,
        whiteTotal: jpWhite,
        diff: jpDiff
      },
      chinese: {
        blackStones: blackAliveStones,
        whiteStones: whiteAliveStones,
        blackTerritory,
        whiteTerritory,
        komi: this.komi,
        blackTotal: cnBlack,
        whiteTotal: cnWhite,
        diff: cnDiff
      },
      winner,
      margin,
      summary: winner === EMPTY
        ? 'ジゴ（引き分け）'
        : `${winner === BLACK ? '黒' : '白'}の ${margin}目勝ち`,
      sgfResult: winner === EMPTY
        ? '0'
        : `${winner === BLACK ? 'B' : 'W'}+${margin}`
    };
  }

  finalizeScore() {
    if (this.phase !== 'scoring') return null;
    const score = this.calculateScore(this.deadStones);
    this.phase = 'finished';
    this.result = {
      ...score,
      byResign: false
    };
    return this.result;
  }

  /**
   * Return snapshot at specific move index (0 = initial board, moves.length = latest)
   */
  getSnapshotAt(moveIndex) {
    const idx = Math.max(0, Math.min(this.snapshots.length - 1, moveIndex));
    return this.snapshots[idx];
  }

  /**
   * Export current game in standard SGF FF[4] format
   */
  toSGF(meta = {}) {
    const letters = 'abcdefghijklmnopqrs';
    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const pb = (meta.blackName || 'Black').replace(/[\]\\]/g, '');
    const pw = (meta.whiteName || 'White').replace(/[\]\\]/g, '');
    const re = this.result ? this.result.sgfResult : '';

    let sgf = `(;GM[1]FF[4]CA[UTF-8]AP[YugenIgo:1.0]SZ[${this.size}]KM[${this.komi}]DT[${dateStr}]PB[${pb}]PW[${pw}]`;
    if (this.handicap >= 2) {
      sgf += `HA[${this.handicap}]AB`;
      for (const s of this.handicapStones) {
        sgf += `[${letters[s.x]}${letters[s.y]}]`;
      }
    }
    if (re) sgf += `RE[${re}]`;

    for (const m of this.moves) {
      const tag = m.color === BLACK ? 'B' : 'W';
      const coord = m.pass ? '' : `${letters[m.x]}${letters[m.y]}`;
      sgf += `;${tag}[${coord}]`;
    }
    sgf += ')';
    return sgf;
  }

  /**
   * Serialize minimal state for localStorage persistence
   */
  serialize() {
    return {
      version: 1,
      size: this.size,
      handicap: this.handicap,
      komi: this.komi,
      phase: this.phase,
      result: this.result,
      deadStones: Array.from(this.deadStones),
      moves: this.moves.map(m => ({ color: m.color, x: m.x, y: m.y, pass: m.pass }))
    };
  }

  static deserialize(data) {
    if (!data || !Array.isArray(data.moves)) return null;
    const game = new GoGame({
      size: data.size,
      handicap: data.handicap,
      komi: data.komi
    });
    for (const m of data.moves) {
      if (m.pass) {
        game.pass();
      } else {
        const res = game.play(m.x, m.y);
        if (!res.ok) return null;
      }
    }
    if (data.phase === 'scoring') {
      game.phase = 'scoring';
      if (Array.isArray(data.deadStones)) {
        game.setDeadStones(data.deadStones);
      }
    } else if (data.phase === 'finished' && data.result) {
      if (Array.isArray(data.deadStones)) {
        game.setDeadStones(data.deadStones);
      }
      game.phase = 'finished';
      game.result = data.result;
    }
    return game;
  }
}
