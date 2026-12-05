/**
 * 幽玄囲碁 — メインアプリケーションコントローラ
 */

import {
  EMPTY,
  BLACK,
  WHITE,
  GoGame,
  coordToLabel,
  findAtariGroups
} from './go-engine.js';
import { chooseMove, estimatePosition, getHint } from './go-ai.js';
import { GoBoardRenderer } from './board-renderer.js';
import { GoSound } from './sound.js';
import { initVisitorCounter } from './visitor-counter.js';

const STORAGE_STATE_KEY = 'yugen_igo_saved_game_v1';
const STORAGE_STATS_KEY = 'yugen_igo_player_stats_v1';
const STORAGE_PREFS_KEY = 'yugen_igo_prefs_v1';

const LEVEL_NAMES = {
  1: '入門（Lv.1）',
  2: '初級（Lv.2）',
  3: '中級（Lv.3）',
  4: '上級（Lv.4）'
};

// DOM References
const els = {
  canvas: document.getElementById('go-board'),
  boardStage: document.getElementById('board-stage'),
  turnBadge: document.getElementById('turn-badge'),
  turnStoneDot: document.getElementById('turn-stone-dot'),
  turnText: document.getElementById('turn-text'),
  thinkingDots: document.getElementById('thinking-dots'),
  moveCountLabel: document.getElementById('move-count-label'),
  komiBadge: document.getElementById('komi-badge'),

  toggleCoords: document.getElementById('toggle-coords'),
  toggleNumbers: document.getElementById('toggle-numbers'),
  toggleTerritory: document.getElementById('toggle-territory'),

  scoringBanner: document.getElementById('scoring-banner'),
  scoringLivePreview: document.getElementById('scoring-live-preview'),
  btnConfirmScore: document.getElementById('btn-confirm-score'),
  btnResumePlay: document.getElementById('btn-resume-play'),

  confirmMoveBar: document.getElementById('confirm-move-bar'),
  confirmMoveText: document.getElementById('confirm-move-text'),
  btnConfirmMove: document.getElementById('btn-confirm-move'),
  btnCancelMove: document.getElementById('btn-cancel-move'),

  statusBanner: document.getElementById('status-banner'),
  statusText: document.getElementById('status-text'),

  playingActions: document.getElementById('playing-actions'),
  btnPass: document.getElementById('btn-pass'),
  btnUndo: document.getElementById('btn-undo'),
  btnHint: document.getElementById('btn-hint'),
  btnResign: document.getElementById('btn-resign'),

  reviewControls: document.getElementById('review-controls'),
  btnRevStart: document.getElementById('btn-rev-start'),
  btnRevPrev: document.getElementById('btn-rev-prev'),
  btnRevNext: document.getElementById('btn-rev-next'),
  btnRevEnd: document.getElementById('btn-rev-end'),
  reviewCounter: document.getElementById('review-counter'),
  btnDownloadSgf: document.getElementById('btn-download-sgf'),
  btnShowResult: document.getElementById('btn-show-result'),
  btnRematch: document.getElementById('btn-rematch'),

  cardBlack: document.getElementById('card-black'),
  cardWhite: document.getElementById('card-white'),
  nameBlack: document.getElementById('name-black'),
  nameWhite: document.getElementById('name-white'),
  roleBlack: document.getElementById('role-black'),
  roleWhite: document.getElementById('role-white'),
  capturesBlack: document.getElementById('captures-black'),
  capturesWhite: document.getElementById('captures-white'),
  evalLabel: document.getElementById('eval-label'),
  evalBarBlack: document.getElementById('eval-bar-black'),

  segSize: document.getElementById('seg-size'),
  segLevel: document.getElementById('seg-level'),
  segMode: document.getElementById('seg-mode'),
  selectHandicap: document.getElementById('select-handicap'),
  selectTheme: document.getElementById('select-theme'),
  chkConfirmTap: document.getElementById('chk-confirm-tap'),
  btnNewGame: document.getElementById('btn-new-game'),

  btnSound: document.getElementById('btn-sound'),
  btnRules: document.getElementById('btn-rules'),

  headerVisitorCount: document.getElementById('header-visitor-count'),
  visitorTotal: document.getElementById('visitor-total'),
  visitorToday: document.getElementById('visitor-today'),
  visitorStatus: document.getElementById('visitor-status'),
  playerRecord: document.getElementById('player-record'),

  modalResult: document.getElementById('modal-result'),
  resultWinnerLabel: document.getElementById('result-winner-label'),
  resultSubLabel: document.getElementById('result-sub-label'),
  resultScoreTable: document.getElementById('result-score-table'),
  resultScoreTbody: document.getElementById('result-score-tbody'),
  resultChineseNote: document.getElementById('result-chinese-note'),
  btnModalReview: document.getElementById('btn-modal-review'),
  btnModalSgf: document.getElementById('btn-modal-sgf'),
  btnModalRematch: document.getElementById('btn-modal-rematch'),

  modalResign: document.getElementById('modal-resign'),
  btnConfirmResign: document.getElementById('btn-confirm-resign'),

  modalRules: document.getElementById('modal-rules'),
  toast: document.getElementById('toast')
};

// Application State
const sound = new GoSound();
const renderer = new GoBoardRenderer(els.canvas);

const config = {
  size: 9,
  level: 3,
  mode: 'cpu-black', // 'cpu-black' (human black) | 'cpu-white' (human white) | 'pvp'
  handicap: 0,
  theme: 'kaya',
  confirmTap: false
};

// Active match settings (may differ from pending form selections until "新しい対局を始める")
let activeMatch = { ...config };
let game = new GoGame({ size: 9, handicap: 0, komi: 6.5 });

let aiWorker = null;
let workerFailed = false;
let workerReqSeq = 0;
const pendingWorkerCalls = new Map();

let isAiThinking = false;
let isHintLoading = false;
let aiGeneration = 0; // Incremented on undo/new game to cancel stale AI replies

let hoverState = null; // { x, y, color, legal }
let pendingConfirm = null; // { x, y, color }
let currentHint = null; // { x, y, pass, reason }
let lastOwnership = null; // Array<number> in [-1, 1]
let lastBlackWinRate = 0.5;
let lastEstLead = 0;
let reviewIndex = null; // null = live board, number = snapshot index during post-game review

let personalVisits = 1;
let playerStats = loadStats();
let toastTimer = null;

// ============================================================================
// Persistence Helpers
// ============================================================================

function loadStats() {
  try {
    const raw = localStorage.getItem(STORAGE_STATS_KEY);
    if (!raw) return { wins: 0, losses: 0, draws: 0 };
    const parsed = JSON.parse(raw);
    return {
      wins: Number(parsed.wins) || 0,
      losses: Number(parsed.losses) || 0,
      draws: Number(parsed.draws) || 0
    };
  } catch (_) {
    return { wins: 0, losses: 0, draws: 0 };
  }
}

function saveStats() {
  try {
    localStorage.setItem(STORAGE_STATS_KEY, JSON.stringify(playerStats));
  } catch (_) {}
  updateRecordDisplay();
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (['kaya', 'katsura', 'slate'].includes(p.theme)) config.theme = p.theme;
    if (typeof p.confirmTap === 'boolean') config.confirmTap = p.confirmTap;
    if (typeof p.showCoords === 'boolean') renderer.showCoords = p.showCoords;
    if (typeof p.showMoveNumbers === 'boolean') renderer.showMoveNumbers = p.showMoveNumbers;
  } catch (_) {}
}

function savePrefs() {
  try {
    localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify({
      theme: config.theme,
      confirmTap: config.confirmTap,
      showCoords: renderer.showCoords,
      showMoveNumbers: renderer.showMoveNumbers
    }));
  } catch (_) {}
}

function saveCurrentGame() {
  try {
    localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify({
      activeMatch,
      game: game.serialize()
    }));
  } catch (_) {}
}

function tryRestoreGame() {
  try {
    const raw = localStorage.getItem(STORAGE_STATE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.game || !parsed.activeMatch) return false;
    const restored = GoGame.deserialize(parsed.game);
    if (!restored) return false;
    game = restored;
    activeMatch = {
      size: restored.size,
      level: Number(parsed.activeMatch.level) || 3,
      mode: parsed.activeMatch.mode || 'cpu-black',
      handicap: restored.handicap,
      theme: config.theme,
      confirmTap: config.confirmTap
    };
    config.size = activeMatch.size;
    config.level = activeMatch.level;
    config.mode = activeMatch.mode;
    config.handicap = activeMatch.handicap;
    return true;
  } catch (_) {
    return false;
  }
}

// ============================================================================
// Web Worker AI Bridge (with graceful main-thread fallback)
// ============================================================================

function ensureWorker() {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (aiWorker) return aiWorker;
  try {
    aiWorker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
    aiWorker.onmessage = (event) => {
      const { id, ok, result, error } = event.data || {};
      const entry = pendingWorkerCalls.get(id);
      if (!entry) return;
      pendingWorkerCalls.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || 'AI worker error'));
    };
    aiWorker.onerror = () => {
      workerFailed = true;
      aiWorker = null;
      for (const [, entry] of pendingWorkerCalls) {
        entry.reject(new Error('Worker failed, falling back'));
      }
      pendingWorkerCalls.clear();
    };
    return aiWorker;
  } catch (_) {
    workerFailed = true;
    return null;
  }
}

function resetWorker() {
  if (aiWorker) {
    try { aiWorker.terminate(); } catch (_) {}
    aiWorker = null;
  }
  for (const [, entry] of pendingWorkerCalls) {
    entry.reject(new Error('Cancelled'));
  }
  pendingWorkerCalls.clear();
}

function callAI(type, payload) {
  const w = ensureWorker();
  if (w) {
    const id = ++workerReqSeq;
    return new Promise((resolve, reject) => {
      pendingWorkerCalls.set(id, { resolve, reject });
      w.postMessage({ id, type, payload });
    }).catch((err) => {
      if (err && err.message === 'Cancelled') throw err;
      // Fallback to synchronous main-thread execution on worker failure
      return runLocalAI(type, payload);
    });
  }
  return runLocalAI(type, payload);
}

function runLocalAI(type, payload) {
  return new Promise((resolve) => {
    setTimeout(() => {
      let res;
      if (type === 'chooseMove') res = chooseMove(payload);
      else if (type === 'estimate') res = estimatePosition(payload);
      else if (type === 'hint') res = getHint(payload);
      if (res && res.ownership instanceof Float32Array) {
        res = { ...res, ownership: Array.from(res.ownership) };
      }
      resolve(res);
    }, 24);
  });
}

function buildAiPayload(extra = {}) {
  return {
    board: Array.from(game.board),
    size: game.size,
    turn: game.turn,
    koPoint: game.koPoint,
    lastMoveIdx: game.lastMove && !game.lastMove.pass
      ? game.indexOf(game.lastMove.x, game.lastMove.y)
      : -1,
    komi: game.komi,
    moveCount: game.moves.length,
    positionKeys: Array.from(game.positionKeys),
    level: activeMatch.level,
    opponentPassed: Boolean(game.lastMove && game.lastMove.pass),
    ...extra
  };
}

// ============================================================================
// Role Helpers
// ============================================================================

function getHumanColor() {
  if (activeMatch.mode === 'cpu-black') return BLACK;
  if (activeMatch.mode === 'cpu-white') return WHITE;
  return null; // PvP: both human
}

function isCpuTurn() {
  if (game.phase !== 'playing') return false;
  if (activeMatch.mode === 'pvp') return false;
  return game.turn !== getHumanColor();
}

function colorName(color) {
  return color === BLACK ? '黒' : '白';
}

// ============================================================================
// UI Updates & Rendering
// ============================================================================

function showToast(msg, durationMs = 2400) {
  els.toast.textContent = msg;
  els.toast.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, durationMs);
}

function setStatus(text, tone = 'normal') {
  els.statusText.textContent = text;
  els.statusBanner.classList.remove('is-alert', 'is-hint');
  if (tone === 'alert') els.statusBanner.classList.add('is-alert');
  if (tone === 'hint') els.statusBanner.classList.add('is-hint');
}

function updateRecordDisplay() {
  const rec = `${playerStats.wins}勝${playerStats.losses}敗`;
  els.playerRecord.textContent = `${rec} · ${personalVisits}回`;
}

function updateEvalDisplay(blackWinRate, estLead = null) {
  const pct = Math.max(4, Math.min(96, Math.round(blackWinRate * 100)));
  els.evalBarBlack.style.width = `${pct}%`;

  if (estLead !== null && Number.isFinite(estLead)) {
    if (Math.abs(estLead) < 1.5) {
      els.evalLabel.textContent = `互角（黒 ${pct}%）`;
    } else if (estLead > 0) {
      els.evalLabel.textContent = `黒 +${Math.abs(estLead).toFixed(1)}目 目安`;
    } else {
      els.evalLabel.textContent = `白 +${Math.abs(estLead).toFixed(1)}目 目安`;
    }
  } else {
    if (pct >= 58) els.evalLabel.textContent = `黒やや優勢（${pct}%）`;
    else if (pct <= 42) els.evalLabel.textContent = `白やや優勢（${100 - pct}%）`;
    else els.evalLabel.textContent = `互角（黒 ${pct}%）`;
  }
}

function syncSettingsUI() {
  // Size buttons
  els.segSize.querySelectorAll('.seg-btn').forEach(btn => {
    btn.classList.toggle('is-selected', Number(btn.dataset.size) === config.size);
  });
  // Level buttons
  els.segLevel.querySelectorAll('.seg-btn').forEach(btn => {
    btn.classList.toggle('is-selected', Number(btn.dataset.level) === config.level);
  });
  // Mode buttons
  els.segMode.querySelectorAll('.seg-btn').forEach(btn => {
    btn.classList.toggle('is-selected', btn.dataset.mode === config.mode);
  });

  // Restrict handicap options cleanly for 9x9
  const maxH = config.size === 9 ? 5 : 9;
  Array.from(els.selectHandicap.options).forEach(opt => {
    const v = Number(opt.value);
    opt.disabled = v > maxH;
  });
  if (config.handicap > maxH) config.handicap = maxH;
  els.selectHandicap.value = String(config.handicap);
  els.selectTheme.value = config.theme;
  els.chkConfirmTap.checked = config.confirmTap;

  // Board view toggles
  els.toggleCoords.setAttribute('aria-pressed', String(renderer.showCoords));
  els.toggleNumbers.setAttribute('aria-pressed', String(renderer.showMoveNumbers));
  els.toggleTerritory.setAttribute('aria-pressed', String(renderer.showTerritory));

  // Sound button
  els.btnSound.setAttribute('aria-pressed', String(sound.isEnabled()));
  els.btnSound.textContent = sound.isEnabled() ? '石音 ON' : '石音 OFF';
}

function computeMoveNumberMap(maxMoveIdx) {
  const map = new Map();
  const limit = typeof maxMoveIdx === 'number' ? maxMoveIdx : game.moves.length;
  for (let i = 0; i < limit; i++) {
    const m = game.moves[i];
    if (!m.pass) {
      map.set(m.y * game.size + m.x, m.moveNumber);
    }
  }
  return map;
}

function resizeBoard() {
  const stageWidth = els.boardStage.clientWidth || 540;
  // Keep comfortable vertical fit on desktop viewports
  const viewportCap = Math.max(360, Math.min(612, window.innerHeight - 235));
  const targetCss = Math.min(stageWidth - 20, viewportCap, 612);
  renderer.setTheme(config.theme);
  renderer.resize(targetCss, game.size);
  renderAll();
}

function renderBoardOnly() {
  const isReview = reviewIndex !== null;
  const snap = isReview ? game.getSnapshotAt(reviewIndex) : null;
  const boardToDraw = isReview ? snap.board : game.board;
  const lastMoveToDraw = isReview ? snap.lastMove : game.lastMove;
  const phaseToDraw = isReview ? 'finished' : game.phase;

  // Atari stones on current board (only while playing live)
  let atariIndices = null;
  if (phaseToDraw === 'playing' && !isReview) {
    const groups = findAtariGroups(boardToDraw, game.size);
    if (groups.length > 0) {
      atariIndices = new Set();
      for (const grp of groups) {
        for (const idx of grp.stones) atariIndices.add(idx);
      }
    }
  }

  let scoringTerritory = null;
  if (!isReview && (game.phase === 'scoring' || (game.phase === 'finished' && game.result && !game.result.byResign))) {
    const sc = game.phase === 'scoring' ? game.calculateScore() : game.result;
    scoringTerritory = sc.territoryMap || null;
  }

  const moveNumbers = renderer.showMoveNumbers
    ? computeMoveNumberMap(isReview ? reviewIndex : game.moves.length)
    : null;

  renderer.render({
    board: boardToDraw,
    size: game.size,
    lastMove: lastMoveToDraw,
    hover: !isReview && !isAiThinking && !isCpuTurn() ? hoverState : null,
    pendingConfirm: !isReview ? pendingConfirm : null,
    hint: !isReview ? currentHint : null,
    atariIndices,
    moveNumbers,
    ownership: lastOwnership,
    scoringTerritory,
    deadStones: !isReview && (game.phase === 'scoring' || game.phase === 'finished') ? game.deadStones : null,
    phase: phaseToDraw
  });
}

function renderAll() {
  const isReview = reviewIndex !== null;
  const snap = isReview ? game.getSnapshotAt(reviewIndex) : null;
  const currentMoveNum = isReview ? reviewIndex : game.moves.length;

  // Player labels
  if (activeMatch.mode === 'pvp') {
    els.nameBlack.textContent = '黒・プレイヤー1';
    els.nameWhite.textContent = '白・プレイヤー2';
    els.roleBlack.textContent = activeMatch.handicap >= 2 ? `置き石 ${activeMatch.handicap}子` : '先手';
    els.roleWhite.textContent = `後手 · コミ+${game.komi}`;
  } else if (activeMatch.mode === 'cpu-black') {
    els.nameBlack.textContent = '黒・あなた';
    els.nameWhite.textContent = '白・CPU';
    els.roleBlack.textContent = activeMatch.handicap >= 2 ? `あなた（${activeMatch.handicap}子局）` : '先手';
    els.roleWhite.textContent = LEVEL_NAMES[activeMatch.level];
  } else {
    els.nameBlack.textContent = '黒・CPU';
    els.nameWhite.textContent = '白・あなた';
    els.roleBlack.textContent = LEVEL_NAMES[activeMatch.level];
    els.roleWhite.textContent = `後手 · コミ+${game.komi}`;
  }

  // Captures & Komi
  const capBlack = isReview ? snap.captures[BLACK] : game.captures[BLACK];
  const capWhite = isReview ? snap.captures[WHITE] : game.captures[WHITE];
  els.capturesBlack.textContent = String(capBlack);
  els.capturesWhite.textContent = String(capWhite);
  els.komiBadge.textContent = `コミ ${game.komi}目`;
  els.moveCountLabel.textContent = `第 ${currentMoveNum} 手`;

  // Active turn cards & top turn badge
  const showBlackTurn = game.phase === 'playing' && game.turn === BLACK;
  const showWhiteTurn = game.phase === 'playing' && game.turn === WHITE;
  els.cardBlack.classList.toggle('is-active', showBlackTurn);
  els.cardWhite.classList.toggle('is-active', showWhiteTurn);

  els.turnBadge.classList.toggle('is-thinking', isAiThinking);
  els.thinkingDots.hidden = !isAiThinking;

  if (game.phase === 'playing') {
    els.turnStoneDot.className = `stone-dot is-sm ${game.turn === BLACK ? 'is-black' : 'is-white'}`;
    if (isAiThinking) {
      els.turnText.textContent = `${colorName(game.turn)}番（CPU思考中）`;
    } else if (activeMatch.mode === 'pvp') {
      els.turnText.textContent = `${colorName(game.turn)}番`;
    } else {
      const who = game.turn === getHumanColor() ? 'あなた' : 'CPU';
      els.turnText.textContent = `${colorName(game.turn)}番（${who}）`;
    }
  } else if (game.phase === 'scoring') {
    els.turnStoneDot.className = 'stone-dot is-sm is-black';
    els.turnText.textContent = '整地・終局確認';
  } else {
    const w = game.result ? game.result.winner : EMPTY;
    els.turnStoneDot.className = `stone-dot is-sm ${w === WHITE ? 'is-white' : 'is-black'}`;
    els.turnText.textContent = game.result ? `終局：${game.result.summary}` : '終局';
  }

  // Canvas cursor states
  els.canvas.classList.toggle('is-waiting', isAiThinking);
  els.canvas.classList.toggle('is-scoring', game.phase === 'scoring');

  // Scoring banner
  if (game.phase === 'scoring') {
    els.scoringBanner.hidden = false;
    const sc = game.calculateScore();
    els.scoringLivePreview.textContent =
      `黒 ${sc.japanese.blackTotal}目 vs 白 ${sc.japanese.whiteTotal}目（${sc.summary}）`;
  } else {
    els.scoringBanner.hidden = true;
  }

  // Confirm move bar
  if (pendingConfirm && game.phase === 'playing') {
    els.confirmMoveBar.hidden = false;
    const lbl = coordToLabel(pendingConfirm.x, pendingConfirm.y, game.size);
    els.confirmMoveText.textContent = `${colorName(pendingConfirm.color)}：${lbl} に着手しますか？`;
  } else {
    els.confirmMoveBar.hidden = true;
  }

  // Action toolbars
  const isFinished = game.phase === 'finished';
  els.playingActions.hidden = isFinished;
  els.reviewControls.hidden = !isFinished;

  if (!isFinished) {
    const canAct = game.phase === 'playing' && !isAiThinking && !isCpuTurn();
    els.btnPass.disabled = !canAct;
    els.btnHint.disabled = !canAct || isHintLoading;
    els.btnHint.textContent = isHintLoading ? '解析中…' : 'ヒント';
    els.btnUndo.disabled = game.moves.length === 0;
    els.btnResign.disabled = game.phase !== 'playing' || isAiThinking;
  } else {
    const idx = reviewIndex !== null ? reviewIndex : game.moves.length;
    els.reviewCounter.textContent = `${idx} / ${game.moves.length}`;
    els.btnRevStart.disabled = idx <= 0;
    els.btnRevPrev.disabled = idx <= 0;
    els.btnRevNext.disabled = idx >= game.moves.length;
    els.btnRevEnd.disabled = idx >= game.moves.length;
  }

  renderBoardOnly();
}

// ============================================================================
// Game Flow Logic
// ============================================================================

function startNewGame(customOpts = null) {
  aiGeneration++;
  resetWorker();
  isAiThinking = false;
  isHintLoading = false;
  hoverState = null;
  pendingConfirm = null;
  currentHint = null;
  lastOwnership = null;
  lastBlackWinRate = 0.5;
  lastEstLead = 0;
  reviewIndex = null;

  if (customOpts) {
    Object.assign(config, customOpts);
  }
  activeMatch = { ...config };
  const komi = activeMatch.handicap >= 2 ? 0.5 : 6.5;

  game = new GoGame({
    size: activeMatch.size,
    handicap: activeMatch.handicap,
    komi
  });

  syncSettingsUI();
  updateEvalDisplay(0.5, 0);
  closeAllModals();
  resizeBoard();
  saveCurrentGame();

  if (isCpuTurn()) {
    setStatus(`新しい対局（${game.size}路盤）を開始しました。CPUの着手を待っています…`);
    triggerCpuMove();
  } else {
    setStatus(`新しい対局（${game.size}路盤・${activeMatch.handicap >= 2 ? `${activeMatch.handicap}子局` : '互先'}）を開始しました。${colorName(game.turn)}番からどうぞ。`);
  }
}

function handleHumanMove(x, y) {
  if (game.phase !== 'playing' || isAiThinking || isCpuTurn()) return;

  const check = game.checkMove(x, y, game.turn);
  if (!check.legal) {
    setStatus(check.reason, 'alert');
    showToast(check.reason);
    return;
  }

  if (config.confirmTap) {
    if (pendingConfirm && pendingConfirm.x === x && pendingConfirm.y === y) {
      pendingConfirm = null;
      executeMove(x, y);
    } else {
      pendingConfirm = { x, y, color: game.turn };
      renderAll();
    }
    return;
  }

  executeMove(x, y);
}

function executeMove(x, y) {
  const prevTurn = game.turn;
  const res = game.play(x, y);
  if (!res.ok) {
    setStatus(res.reason, 'alert');
    return;
  }

  pendingConfirm = null;
  currentHint = null;
  hoverState = null;
  sound.playStone(res.move.capturedCount);

  const label = coordToLabel(x, y, game.size);
  const capMsg = res.move.capturedCount > 0 ? `（${res.move.capturedCount}子取り）` : '';
  setStatus(`${colorName(prevTurn)}は ${label} に着手しました${capMsg}。`);

  saveCurrentGame();
  renderAll();

  if (isCpuTurn()) {
    triggerCpuMove();
  } else if (renderer.showTerritory) {
    refreshLiveEstimate();
  }
}

function handleHumanPass() {
  if (game.phase !== 'playing' || isAiThinking || isCpuTurn()) return;
  const prevTurn = game.turn;
  const res = game.pass();
  if (!res.ok) return;

  pendingConfirm = null;
  currentHint = null;
  sound.playPass();
  saveCurrentGame();

  if (res.enteredScoring) {
    enterScoringPhase();
  } else {
    setStatus(`${colorName(prevTurn)}がパスしました。`);
    renderAll();
    if (isCpuTurn()) {
      triggerCpuMove();
    }
  }
}

async function triggerCpuMove() {
  if (!isCpuTurn()) return;
  const gen = ++aiGeneration;
  isAiThinking = true;
  pendingConfirm = null;
  currentHint = null;
  renderAll();

  const startedAt = Date.now();
  try {
    const move = await callAI('chooseMove', buildAiPayload());
    if (gen !== aiGeneration || game.phase !== 'playing') return;

    // Brief natural pacing if CPU responded almost instantaneously (e.g. Lv.1)
    const elapsed = Date.now() - startedAt;
    if (elapsed < 240) {
      await new Promise(r => setTimeout(r, 240 - elapsed));
    }
    if (gen !== aiGeneration || game.phase !== 'playing') return;

    isAiThinking = false;

    if (move.ownership) {
      lastOwnership = move.ownership;
    }
    if (typeof move.winRate === 'number') {
      const blackWR = game.turn === BLACK ? move.winRate : 1 - move.winRate;
      lastBlackWinRate = blackWR;
      updateEvalDisplay(blackWR);
    }

    const cpuColor = game.turn;
    if (move.pass) {
      const pRes = game.pass();
      sound.playPass();
      saveCurrentGame();
      if (pRes.enteredScoring) {
        enterScoringPhase();
      } else {
        setStatus(`CPU（${colorName(cpuColor)}）がパスしました。あなたも終局に同意する場合は「パス」を押してください。`);
        renderAll();
      }
      return;
    }

    const playRes = game.play(move.x, move.y);
    if (!playRes.ok) {
      // Safety fallback: if somehow illegal, pass cleanly
      const pRes = game.pass();
      sound.playPass();
      saveCurrentGame();
      if (pRes.enteredScoring) enterScoringPhase();
      else renderAll();
      return;
    }

    sound.playStone(playRes.move.capturedCount);
    const label = coordToLabel(move.x, move.y, game.size);
    const capMsg = playRes.move.capturedCount > 0 ? `（${playRes.move.capturedCount}子取り）` : '';

    // Check if human has any stone in atari after CPU move
    const atariGroups = findAtariGroups(game.board, game.size);
    const humanColor = getHumanColor();
    const humanInAtari = humanColor && atariGroups.some(grp => grp.color === humanColor);

    if (humanInAtari) {
      setStatus(`CPU（${colorName(cpuColor)}）は ${label} に着手${capMsg}。あなたの石がアタリです！`, 'alert');
    } else {
      setStatus(`CPU（${colorName(cpuColor)}）は ${label} に着手しました${capMsg}。`);
    }

    saveCurrentGame();
    renderAll();
  } catch (err) {
    if (gen !== aiGeneration) return;
    isAiThinking = false;
    renderAll();
  }
}

async function enterScoringPhase() {
  const gen = ++aiGeneration;
  isAiThinking = false;
  setStatus('双方パスしました。死石を自動判定しています…');
  renderAll();

  try {
    const est = await callAI('estimate', buildAiPayload({ playouts: 220 }));
    if (gen !== aiGeneration || game.phase !== 'scoring') return;
    lastOwnership = est.ownership;
    lastBlackWinRate = est.blackWinRate;
    lastEstLead = est.estimatedLead;
    updateEvalDisplay(est.blackWinRate, est.estimatedLead);
    game.setDeadStones(est.deadStones || []);
    saveCurrentGame();
    setStatus('整地フェーズ：死んでいる石をクリックで調整し、「終局を確定する」を押してください。');
    renderAll();
  } catch (_) {
    if (gen !== aiGeneration) return;
    renderAll();
  }
}

function finalizeCurrentScore() {
  if (game.phase !== 'scoring') return;
  const result = game.finalizeScore();
  if (!result) return;
  sound.playGameEnd();
  recordFinishedMatch(result);
  reviewIndex = game.moves.length;
  saveCurrentGame();
  renderAll();
  openResultModal();
}

function recordFinishedMatch(result) {
  if (activeMatch.mode === 'pvp') return;
  const human = getHumanColor();
  if (result.winner === EMPTY) playerStats.draws++;
  else if (result.winner === human) playerStats.wins++;
  else playerStats.losses++;
  saveStats();
}

function handleUndo() {
  if (game.moves.length === 0) return;
  aiGeneration++;
  if (isAiThinking) {
    resetWorker();
    isAiThinking = false;
    game.undo(1);
  } else if (activeMatch.mode === 'pvp') {
    game.undo(1);
  } else {
    // Undo back to human's previous turn
    const human = getHumanColor();
    if (game.phase === 'scoring') {
      game.undo(game.turn === human ? 2 : 1);
    } else if (game.turn === human && game.moves.length >= 2) {
      game.undo(2);
    } else {
      game.undo(1);
    }
  }

  pendingConfirm = null;
  currentHint = null;
  reviewIndex = null;
  saveCurrentGame();
  setStatus('一手戻しました。');
  renderAll();

  if (isCpuTurn()) {
    triggerCpuMove();
  }
}

async function handleHint() {
  if (game.phase !== 'playing' || isAiThinking || isCpuTurn() || isHintLoading) return;
  const gen = aiGeneration;
  isHintLoading = true;
  setStatus('AIが推奨手を解析しています…');
  renderAll();

  try {
    const hint = await callAI('hint', buildAiPayload());
    if (gen !== aiGeneration || game.phase !== 'playing') return;
    isHintLoading = false;
    currentHint = hint;

    if (hint.pass) {
      setStatus(`ヒント：パスが有力です（${hint.reason}）`, 'hint');
    } else {
      const lbl = coordToLabel(hint.x, hint.y, game.size);
      setStatus(`ヒント：${lbl} がおすすめです（${hint.reason}）`, 'hint');
    }
    renderAll();
  } catch (_) {
    isHintLoading = false;
    renderAll();
  }
}

async function refreshLiveEstimate() {
  if (game.phase !== 'playing' || isAiThinking) return;
  const gen = aiGeneration;
  try {
    const est = await callAI('estimate', buildAiPayload({ playouts: 140 }));
    if (gen !== aiGeneration) return;
    lastOwnership = est.ownership;
    lastBlackWinRate = est.blackWinRate;
    lastEstLead = est.estimatedLead;
    updateEvalDisplay(est.blackWinRate, est.estimatedLead);
    renderBoardOnly();
  } catch (_) {}
}

// ============================================================================
// Result Modal & SGF Download
// ============================================================================

function openResultModal() {
  const res = game.result;
  if (!res) return;

  els.resultWinnerLabel.textContent = res.summary;

  if (res.byResign) {
    els.resultSubLabel.textContent = `${colorName(res.resignedBy)}の投了により終局（全 ${game.moves.length} 手）`;
    els.resultScoreTable.hidden = true;
    els.resultChineseNote.textContent = '';
  } else {
    els.resultSubLabel.textContent = `日本ルール整地・コミ ${game.komi}目（全 ${game.moves.length} 手）`;
    els.resultScoreTable.hidden = false;
    const jp = res.japanese;
    const cn = res.chinese;
    els.resultScoreTbody.innerHTML = `
      <tr>
        <td>地（囲んだ空点）</td>
        <td>${jp.blackTerritory}</td>
        <td>${jp.whiteTerritory}</td>
      </tr>
      <tr>
        <td>アゲハマ（取った石）</td>
        <td>${jp.blackCaptures}</td>
        <td>${jp.whiteCaptures}</td>
      </tr>
      <tr>
        <td>盤上の死石（加算）</td>
        <td>${jp.blackDeadBonus}</td>
        <td>${jp.whiteDeadBonus}</td>
      </tr>
      <tr>
        <td>コミ</td>
        <td>0</td>
        <td>${jp.komi}</td>
      </tr>
      <tr class="is-total">
        <td>合計</td>
        <td>${jp.blackTotal} 目</td>
        <td>${jp.whiteTotal} 目</td>
      </tr>
    `;
    els.resultChineseNote.textContent =
      `参考（中国ルール・生石＋地＋コミ）：黒 ${cn.blackTotal} vs 白 ${cn.whiteTotal}`;
  }

  els.modalResult.hidden = false;
}

function downloadSGF() {
  const sgf = game.toSGF({
    blackName: els.nameBlack.textContent,
    whiteName: els.nameWhite.textContent
  });
  const blob = new Blob([sgf], { type: 'application/x-go-sgf;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  a.href = url;
  a.download = `yugen-igo-${game.size}x${game.size}-${stamp}.sgf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('SGF形式の棋譜を保存しました');
}

function closeAllModals() {
  els.modalResult.hidden = true;
  els.modalResign.hidden = true;
  els.modalRules.hidden = true;
}

// ============================================================================
// Event Wiring
// ============================================================================

function bindEvents() {
  // Canvas pointer hover & click
  els.canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    if (game.phase !== 'playing' || isAiThinking || isCpuTurn()) {
      if (hoverState) {
        hoverState = null;
        renderBoardOnly();
      }
      return;
    }
    const coord = renderer.pointerToCoord(e.clientX, e.clientY);
    if (!coord) {
      if (hoverState) {
        hoverState = null;
        renderBoardOnly();
      }
      return;
    }
    if (hoverState && hoverState.x === coord.x && hoverState.y === coord.y) return;
    const chk = game.checkMove(coord.x, coord.y, game.turn);
    hoverState = { x: coord.x, y: coord.y, color: game.turn, legal: chk.legal };
    renderBoardOnly();
  });

  els.canvas.addEventListener('pointerleave', () => {
    if (hoverState) {
      hoverState = null;
      renderBoardOnly();
    }
  });

  els.canvas.addEventListener('click', (e) => {
    const coord = renderer.pointerToCoord(e.clientX, e.clientY);
    if (!coord) return;

    if (game.phase === 'scoring') {
      if (game.toggleDeadGroup(coord.x, coord.y)) {
        sound.playPass();
        saveCurrentGame();
        renderAll();
      }
      return;
    }
    if (game.phase === 'playing') {
      handleHumanMove(coord.x, coord.y);
    }
  });

  // Two-step confirm controls
  els.btnConfirmMove.addEventListener('click', () => {
    if (pendingConfirm) {
      const { x, y } = pendingConfirm;
      pendingConfirm = null;
      executeMove(x, y);
    }
  });
  els.btnCancelMove.addEventListener('click', () => {
    pendingConfirm = null;
    renderAll();
  });

  // Board view toggles
  els.toggleCoords.addEventListener('click', () => {
    renderer.showCoords = !renderer.showCoords;
    savePrefs();
    syncSettingsUI();
    resizeBoard();
  });

  els.toggleNumbers.addEventListener('click', () => {
    renderer.showMoveNumbers = !renderer.showMoveNumbers;
    savePrefs();
    syncSettingsUI();
    renderBoardOnly();
  });

  els.toggleTerritory.addEventListener('click', () => {
    renderer.showTerritory = !renderer.showTerritory;
    syncSettingsUI();
    renderBoardOnly();
    if (renderer.showTerritory) {
      refreshLiveEstimate();
    }
  });

  // Scoring phase actions
  els.btnConfirmScore.addEventListener('click', finalizeCurrentScore);
  els.btnResumePlay.addEventListener('click', () => {
    if (game.resumeFromScoring()) {
      setStatus('対局を再開しました。');
      saveCurrentGame();
      renderAll();
      if (isCpuTurn()) triggerCpuMove();
    }
  });

  // Main action buttons
  els.btnPass.addEventListener('click', handleHumanPass);
  els.btnUndo.addEventListener('click', handleUndo);
  els.btnHint.addEventListener('click', handleHint);
  els.btnResign.addEventListener('click', () => {
    if (game.phase !== 'playing' || isAiThinking) return;
    els.modalResign.hidden = false;
  });
  els.btnConfirmResign.addEventListener('click', () => {
    els.modalResign.hidden = true;
    const resignColor = activeMatch.mode === 'pvp' ? game.turn : getHumanColor();
    const r = game.resign(resignColor);
    if (r.ok) {
      sound.playGameEnd();
      recordFinishedMatch(r.result);
      reviewIndex = game.moves.length;
      saveCurrentGame();
      setStatus(`終局：${r.result.summary}`);
      renderAll();
      openResultModal();
    }
  });

  // Review controls
  const stepReview = (nextIdx) => {
    reviewIndex = Math.max(0, Math.min(game.moves.length, nextIdx));
    renderAll();
  };
  els.btnRevStart.addEventListener('click', () => stepReview(0));
  els.btnRevPrev.addEventListener('click', () => stepReview((reviewIndex ?? game.moves.length) - 1));
  els.btnRevNext.addEventListener('click', () => stepReview((reviewIndex ?? game.moves.length) + 1));
  els.btnRevEnd.addEventListener('click', () => stepReview(game.moves.length));
  els.btnDownloadSgf.addEventListener('click', downloadSGF);
  els.btnShowResult.addEventListener('click', openResultModal);
  els.btnRematch.addEventListener('click', () => startNewGame());

  // Settings segmented controls
  els.segSize.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    config.size = Number(btn.dataset.size);
    syncSettingsUI();
  });
  els.segLevel.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    config.level = Number(btn.dataset.level);
    syncSettingsUI();
  });
  els.segMode.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    config.mode = btn.dataset.mode;
    syncSettingsUI();
  });
  els.selectHandicap.addEventListener('change', () => {
    config.handicap = Number(els.selectHandicap.value) || 0;
  });
  els.selectTheme.addEventListener('change', () => {
    config.theme = els.selectTheme.value;
    savePrefs();
    renderer.setTheme(config.theme);
    renderBoardOnly();
  });
  els.chkConfirmTap.addEventListener('change', () => {
    config.confirmTap = els.chkConfirmTap.checked;
    pendingConfirm = null;
    savePrefs();
    renderAll();
  });
  els.btnNewGame.addEventListener('click', () => startNewGame());

  // Header controls
  els.btnSound.addEventListener('click', () => {
    sound.toggle();
    syncSettingsUI();
  });
  els.btnRules.addEventListener('click', () => {
    els.modalRules.hidden = false;
  });

  // Result modal actions
  els.btnModalReview.addEventListener('click', () => {
    els.modalResult.hidden = true;
    reviewIndex = game.moves.length;
    renderAll();
  });
  els.btnModalSgf.addEventListener('click', downloadSGF);
  els.btnModalRematch.addEventListener('click', () => startNewGame());

  // Generic modal close triggers & backdrop click
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', closeAllModals);
  });
  [els.modalResult, els.modalResign, els.modalRules].forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeAllModals();
    });
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.key === 'Escape') {
      closeAllModals();
      if (pendingConfirm) {
        pendingConfirm = null;
        renderAll();
      }
      return;
    }
    const modalOpen = !els.modalResult.hidden || !els.modalResign.hidden || !els.modalRules.hidden;
    if (modalOpen) return;

    if (game.phase === 'finished') {
      if (e.key === 'ArrowLeft') stepReview((reviewIndex ?? game.moves.length) - 1);
      else if (e.key === 'ArrowRight') stepReview((reviewIndex ?? game.moves.length) + 1);
      return;
    }

    if (e.key === 'p' || e.key === 'P') handleHumanPass();
    else if ((e.key === 'z' || e.key === 'Z') && !e.ctrlKey && !e.metaKey) handleUndo();
    else if (e.key === 'h' || e.key === 'H') handleHint();
  });

  // Responsive canvas resize
  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(resizeBoard);
  });
}

// ============================================================================
// Visitor Counter Bootstrap
// ============================================================================

async function setupVisitorCounter() {
  try {
    const res = await initVisitorCounter();
    personalVisits = res.personal || 1;
    updateRecordDisplay();

    const totalText = res.total !== null ? res.total.toLocaleString('ja-JP') : '1';
    const todayText = res.today !== null ? `${res.today.toLocaleString('ja-JP')} 人` : '—';

    els.headerVisitorCount.textContent = totalText;
    els.visitorTotal.textContent = totalText;
    els.visitorToday.textContent = todayText;

    if (res.mode === 'live' || res.mode === 'custom') {
      els.visitorStatus.textContent = 'リアルタイム集計';
      els.visitorStatus.classList.remove('is-local');
    } else {
      els.visitorStatus.textContent = 'ローカル記録';
      els.visitorStatus.classList.add('is-local');
    }
  } catch (_) {
    els.headerVisitorCount.textContent = String(personalVisits);
    els.visitorTotal.textContent = String(personalVisits);
    els.visitorToday.textContent = '1 人';
    els.visitorStatus.textContent = 'ローカル記録';
    els.visitorStatus.classList.add('is-local');
  }
}

// ============================================================================
// App Initialization
// ============================================================================

function init() {
  loadPrefs();
  const restored = tryRestoreGame();
  syncSettingsUI();
  updateRecordDisplay();
  bindEvents();
  resizeBoard();

  if (restored && game.moves.length > 0) {
    if (game.phase === 'finished') {
      reviewIndex = game.moves.length;
      setStatus(`前回の終局図を復元しました（${game.result ? game.result.summary : ''}）。`);
    } else if (game.phase === 'scoring') {
      setStatus('前回の整地画面を復元しました。死石を確認して終局を確定できます。');
    } else {
      setStatus(`前回の対局（${game.size}路盤・第${game.moves.length}手）を復元しました。`);
      if (isCpuTurn()) triggerCpuMove();
    }
    renderAll();
  } else {
    setStatus('盤上の交点をクリックして黒石を打ってください（9路盤・CPU中級）。');
  }

  setupVisitorCounter();
}

init();
