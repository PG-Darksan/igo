/**
 * 幽玄囲碁 — 高精細 HTML5 Canvas 碁盤レンダラー
 * - 本榧 (hon-kaya) / 新桂 (katsura) / 玄石 (dark slate) のリアルな木目・質感
 * - 那智黒石 & 蛤碁石の立体シェーディングとドロップシャドウ
 * - 着手プレビュー(違法手警告×表示)、最終手マーカー、手数表示、座標表示
 * - ヒント強調リング、アタリ警告表示、地合いヒートマップ、整地死石マーク
 */

import { EMPTY, BLACK, WHITE, getStarPoints } from './go-engine.js';

const COORD_LETTERS = 'ABCDEFGHJKLMNOPQRST';

const THEMES = {
  kaya: {
    name: '本榧',
    baseTop: '#e7c27c',
    baseMid: '#dab062',
    baseBot: '#c79746',
    grainDark: 'rgba(122, 74, 21, 0.085)',
    grainLight: 'rgba(255, 240, 200, 0.11)',
    frameStroke: '#8d5b20',
    lineColor: 'rgba(38, 24, 9, 0.86)',
    starColor: '#261809',
    coordColor: 'rgba(62, 39, 14, 0.72)',
    lastBlackRing: '#e6533c',
    lastWhiteRing: '#c83e2b'
  },
  katsura: {
    name: '新桂',
    baseTop: '#cfa062',
    baseMid: '#bc8a4b',
    baseBot: '#a57135',
    grainDark: 'rgba(72, 38, 10, 0.11)',
    grainLight: 'rgba(255, 224, 178, 0.08)',
    frameStroke: '#663c14',
    lineColor: 'rgba(28, 16, 6, 0.88)',
    starColor: '#1e1105',
    coordColor: 'rgba(46, 26, 8, 0.78)',
    lastBlackRing: '#f2654c',
    lastWhiteRing: '#c43a27'
  },
  slate: {
    name: '玄石',
    baseTop: '#2c333b',
    baseMid: '#242a31',
    baseBot: '#1d2228',
    grainDark: 'rgba(0, 0, 0, 0.18)',
    grainLight: 'rgba(255, 255, 255, 0.03)',
    frameStroke: '#14181d',
    lineColor: 'rgba(222, 212, 194, 0.42)',
    starColor: 'rgba(232, 222, 204, 0.75)',
    coordColor: 'rgba(218, 208, 190, 0.62)',
    lastBlackRing: '#f06a52',
    lastWhiteRing: '#d94d38'
  }
};

export class GoBoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.size = 9;
    this.themeKey = 'kaya';
    this.showCoords = true;
    this.showMoveNumbers = false;
    this.showTerritory = false;
    this.showAtari = true;

    this.cssSize = 540;
    this.dpr = 1;
    this.margin = 36;
    this.cell = 58;

    this.woodCanvas = null;
    this.woodCacheKey = '';
  }

  setTheme(themeKey) {
    if (THEMES[themeKey]) {
      this.themeKey = themeKey;
      this.woodCacheKey = '';
    }
  }

  resize(cssPixels, boardSize) {
    this.size = boardSize;
    this.cssSize = Math.max(260, Math.floor(cssPixels));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    this.canvas.width = Math.round(this.cssSize * this.dpr);
    this.canvas.height = Math.round(this.cssSize * this.dpr);
    this.canvas.style.width = `${this.cssSize}px`;
    this.canvas.style.height = `${this.cssSize}px`;

    const padRatio = this.showCoords ? (this.size === 19 ? 0.068 : 0.082) : 0.055;
    this.margin = Math.round(this.cssSize * padRatio);
    this.cell = (this.cssSize - this.margin * 2) / (this.size - 1);
    this.woodCacheKey = '';
  }

  /**
   * Convert pointer client coordinates to nearest board intersection { x, y } or null
   */
  pointerToCoord(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const scaleX = this.cssSize / rect.width;
    const scaleY = this.cssSize / rect.height;
    const bx = px * scaleX;
    const by = py * scaleY;

    const gx = Math.round((bx - this.margin) / this.cell);
    const gy = Math.round((by - this.margin) / this.cell);
    if (gx < 0 || gy < 0 || gx >= this.size || gy >= this.size) return null;

    const ix = this.margin + gx * this.cell;
    const iy = this.margin + gy * this.cell;
    const dist = Math.hypot(bx - ix, by - iy);
    if (dist > this.cell * 0.48) return null;
    return { x: gx, y: gy };
  }

  _buildWoodSurface() {
    const key = `${this.cssSize}_${this.dpr}_${this.themeKey}`;
    if (this.woodCanvas && this.woodCacheKey === key) return this.woodCanvas;

    const t = THEMES[this.themeKey] || THEMES.kaya;
    const off = document.createElement('canvas');
    off.width = this.canvas.width;
    off.height = this.canvas.height;
    const ctx = off.getContext('2d');
    ctx.scale(this.dpr, this.dpr);

    const w = this.cssSize;
    const grad = ctx.createLinearGradient(0, 0, w * 0.85, w);
    grad.addColorStop(0, t.baseTop);
    grad.addColorStop(0.52, t.baseMid);
    grad.addColorStop(1, t.baseBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, w);

    // Subtle organic wood grain (masame lines) using deterministic pseudo-random
    let seed = this.themeKey === 'kaya' ? 1337 : (this.themeKey === 'katsura' ? 4242 : 9001);
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    if (this.themeKey !== 'slate') {
      const stripCount = Math.floor(w * 0.55);
      for (let i = 0; i < stripCount; i++) {
        const x = (i / stripCount) * w + (rand() - 0.5) * 3;
        const width = 0.7 + rand() * 2.1;
        ctx.strokeStyle = rand() > 0.38 ? t.grainDark : t.grainLight;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        const sway1 = (rand() - 0.5) * 6;
        const sway2 = (rand() - 0.5) * 6;
        ctx.bezierCurveTo(x + sway1, w * 0.33, x + sway2, w * 0.66, x + (rand() - 0.5) * 3, w);
        ctx.stroke();
      }
    } else {
      // Subtle matte stone grain for dark slate board
      for (let i = 0; i < 650; i++) {
        const x = rand() * w;
        const y = rand() * w;
        const r = 0.6 + rand() * 1.6;
        ctx.fillStyle = rand() > 0.5 ? t.grainDark : t.grainLight;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Gentle warm ambient vignette around board edge
    const vig = ctx.createRadialGradient(w * 0.5, w * 0.45, w * 0.25, w * 0.5, w * 0.5, w * 0.74);
    vig.addColorStop(0, 'rgba(255, 255, 255, 0.04)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.13)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, w);

    // Subtle inner bevel highlight
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(1, 1, w - 2, w - 2);

    this.woodCanvas = off;
    this.woodCacheKey = key;
    return off;
  }

  /**
   * Main render pass
   */
  render(state) {
    const {
      board,
      size,
      lastMove = null,
      hover = null, // { x, y, color, legal }
      pendingConfirm = null, // { x, y, color } for mobile confirm mode
      hint = null, // { x, y }
      atariIndices = null, // Set<number>
      moveNumbers = null, // Map<idx, moveNumber>
      ownership = null, // Array/Float32Array in [-1, 1]
      scoringTerritory = null, // Uint8Array (0/1/2)
      deadStones = null, // Set<number>
      phase = 'playing'
    } = state;

    if (size !== this.size) {
      this.resize(this.cssSize, size);
    }

    const ctx = this.ctx;
    const t = THEMES[this.themeKey] || THEMES.kaya;
    const wood = this._buildWoodSurface();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(wood, 0, 0);
    ctx.scale(this.dpr, this.dpr);

    const m = this.margin;
    const c = this.cell;
    const span = c * (size - 1);

    // 1. Grid lines
    ctx.strokeStyle = t.lineColor;
    ctx.lineCap = 'square';
    for (let i = 0; i < size; i++) {
      const pos = Math.round(m + i * c) + 0.5;
      ctx.lineWidth = (i === 0 || i === size - 1) ? 1.55 : 0.95;

      // Vertical
      ctx.beginPath();
      ctx.moveTo(pos, m);
      ctx.lineTo(pos, m + span);
      ctx.stroke();

      // Horizontal
      ctx.beginPath();
      ctx.moveTo(m, pos);
      ctx.lineTo(m + span, pos);
      ctx.stroke();
    }

    // 2. Star points (Hoshi)
    const stars = getStarPoints(size);
    const starR = Math.max(2.6, Math.min(4.2, c * 0.088));
    ctx.fillStyle = t.starColor;
    for (const [sx, sy] of stars) {
      ctx.beginPath();
      ctx.arc(m + sx * c, m + sy * c, starR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Coordinates (A-T skipping I, 1-size)
    if (this.showCoords) {
      const fontSize = Math.max(9, Math.min(12.5, Math.round(m * 0.34)));
      ctx.font = `600 ${fontSize}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillStyle = t.coordColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const offset = Math.max(11, m * 0.52);

      for (let i = 0; i < size; i++) {
        const letter = COORD_LETTERS[i];
        const numLabel = String(size - i);
        const px = m + i * c;
        const py = m + i * c;
        ctx.fillText(letter, px, m - offset);
        ctx.fillText(letter, px, m + span + offset);
        ctx.fillText(numLabel, m - offset, py);
        ctx.fillText(numLabel, m + span + offset, py);
      }
    }

    // 4. Live Territory Ownership Heatmap (when enabled during play)
    if (this.showTerritory && ownership && phase === 'playing') {
      const sq = c * 0.34;
      for (let idx = 0; idx < board.length; idx++) {
        if (board[idx] !== EMPTY) continue;
        const val = ownership[idx];
        const strength = Math.abs(val);
        if (strength < 0.28) continue;
        const x = idx % size;
        const y = Math.floor(idx / size);
        const cx = m + x * c;
        const cy = m + y * c;
        const s = sq * (0.55 + strength * 0.55);
        ctx.fillStyle = val > 0
          ? `rgba(20, 19, 18, ${(strength * 0.58).toFixed(2)})`
          : `rgba(255, 253, 248, ${(strength * 0.72).toFixed(2)})`;
        ctx.fillRect(cx - s / 2, cy - s / 2, s, s);
        if (val < 0) {
          ctx.strokeStyle = `rgba(60, 52, 42, ${(strength * 0.35).toFixed(2)})`;
          ctx.lineWidth = 0.8;
          ctx.strokeRect(cx - s / 2, cy - s / 2, s, s);
        }
      }
    }

    // 5. Stones
    const stoneR = c * 0.468;
    for (let idx = 0; idx < board.length; idx++) {
      const v = board[idx];
      if (v === EMPTY) continue;
      const x = idx % size;
      const y = Math.floor(idx / size);
      const isDead = Boolean(deadStones && deadStones.has(idx));
      this._drawStone(ctx, m + x * c, m + y * c, stoneR, v, isDead ? 0.42 : 1.0);

      if (isDead) {
        // Draw crisp dead-stone mark over dimmed stone
        const cx = m + x * c;
        const cy = m + y * c;
        const xr = stoneR * 0.38;
        ctx.strokeStyle = v === BLACK ? '#ff8e7a' : '#b93b2a';
        ctx.lineWidth = Math.max(1.8, stoneR * 0.12);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - xr, cy - xr);
        ctx.lineTo(cx + xr, cy + xr);
        ctx.moveTo(cx + xr, cy - xr);
        ctx.lineTo(cx - xr, cy + xr);
        ctx.stroke();
      }
    }

    // 6. Scoring Phase Final Territory Markers (small crisp squares on empty & dead points)
    if (scoringTerritory && (phase === 'scoring' || phase === 'finished')) {
      const sq = Math.max(5, c * 0.28);
      for (let idx = 0; idx < scoringTerritory.length; idx++) {
        const owner = scoringTerritory[idx];
        if (owner === EMPTY) continue;
        const x = idx % size;
        const y = Math.floor(idx / size);
        const cx = m + x * c;
        const cy = m + y * c;
        ctx.fillStyle = owner === BLACK ? '#181615' : '#fffdf8';
        ctx.fillRect(cx - sq / 2, cy - sq / 2, sq, sq);
        ctx.strokeStyle = owner === BLACK ? 'rgba(255,255,255,0.45)' : 'rgba(30,24,18,0.65)';
        ctx.lineWidth = 1;
        ctx.strokeRect(cx - sq / 2, cy - sq / 2, sq, sq);
      }
    }

    // 7. Atari Warning Subtle Indicator
    if (this.showAtari && atariIndices && atariIndices.size > 0 && phase === 'playing') {
      for (const idx of atariIndices) {
        const v = board[idx];
        if (v === EMPTY) continue;
        const cx = m + (idx % size) * c;
        const cy = m + Math.floor(idx / size) * c;
        ctx.strokeStyle = 'rgba(214, 72, 48, 0.85)';
        ctx.lineWidth = Math.max(1.5, stoneR * 0.1);
        ctx.beginPath();
        ctx.arc(cx, cy, stoneR * 0.22, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 8. Move Numbers Overlay (optional toggle)
    if (this.showMoveNumbers && moveNumbers) {
      const numFont = Math.max(8, Math.round(stoneR * 0.78));
      ctx.font = `700 ${numFont}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const [idx, num] of moveNumbers.entries()) {
        const v = board[idx];
        if (v === EMPTY) continue;
        const cx = m + (idx % size) * c;
        const cy = m + Math.floor(idx / size) * c;
        const isLast = lastMove && !lastMove.pass && lastMove.x === idx % size && lastMove.y === Math.floor(idx / size);
        ctx.fillStyle = isLast
          ? (v === BLACK ? '#ff8b78' : '#c83e2b')
          : (v === BLACK ? '#f5efe2' : '#1f1c18');
        ctx.fillText(String(num), cx, cy + 0.5);
      }
    } else if (lastMove && !lastMove.pass && phase !== 'scoring') {
      // 9. Last-move marker (elegant concentric ring)
      const idx = lastMove.y * size + lastMove.x;
      const v = board[idx];
      if (v !== EMPTY) {
        const cx = m + lastMove.x * c;
        const cy = m + lastMove.y * c;
        ctx.strokeStyle = v === BLACK ? t.lastBlackRing : t.lastWhiteRing;
        ctx.lineWidth = Math.max(2, stoneR * 0.13);
        ctx.beginPath();
        ctx.arc(cx, cy, stoneR * 0.44, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 10. Hint highlight marker
    if (hint && !hint.pass && phase === 'playing') {
      const cx = m + hint.x * c;
      const cy = m + hint.y * c;
      ctx.save();
      ctx.strokeStyle = '#c88a1e';
      ctx.fillStyle = 'rgba(230, 173, 56, 0.26)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(cx, cy, stoneR * 0.78, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#7c4a03';
      ctx.font = `700 ${Math.max(10, Math.round(stoneR * 0.65))}px "Noto Sans JP", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('好', cx, cy + 0.5);
      ctx.restore();
    }

    // 11. Mobile confirmation ghost stone
    if (pendingConfirm && phase === 'playing') {
      const cx = m + pendingConfirm.x * c;
      const cy = m + pendingConfirm.y * c;
      this._drawStone(ctx, cx, cy, stoneR, pendingConfirm.color, 0.68);
      ctx.strokeStyle = '#b93b2a';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(cx, cy, stoneR * 1.04, 0, Math.PI * 2);
      ctx.stroke();
    } else if (hover && phase === 'playing') {
      // 12. Desktop hover ghost stone or illegal X warning
      const cx = m + hover.x * c;
      const cy = m + hover.y * c;
      if (hover.legal) {
        this._drawStone(ctx, cx, cy, stoneR, hover.color, 0.44);
      } else if (board[hover.y * size + hover.x] === EMPTY) {
        const xr = stoneR * 0.36;
        ctx.strokeStyle = 'rgba(185, 59, 42, 0.85)';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - xr, cy - xr);
        ctx.lineTo(cx + xr, cy + xr);
        ctx.moveTo(cx + xr, cy - xr);
        ctx.lineTo(cx - xr, cy + xr);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  _drawStone(ctx, cx, cy, r, color, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;

    // Soft cast shadow on board
    ctx.fillStyle = color === BLACK ? 'rgba(12, 8, 4, 0.34)' : 'rgba(18, 12, 6, 0.26)';
    ctx.beginPath();
    ctx.arc(cx + r * 0.11, cy + r * 0.15, r * 0.99, 0, Math.PI * 2);
    ctx.fill();

    if (color === BLACK) {
      // Nachiguro slate stone
      const grad = ctx.createRadialGradient(
        cx - r * 0.32, cy - r * 0.34, r * 0.08,
        cx, cy, r
      );
      grad.addColorStop(0, '#5a5752');
      grad.addColorStop(0.28, '#282623');
      grad.addColorStop(0.75, '#121110');
      grad.addColorStop(1, '#070706');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // Subtle slate rim catchlight
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    } else {
      // Hamaguri clamshell white stone
      const grad = ctx.createRadialGradient(
        cx - r * 0.3, cy - r * 0.32, r * 0.1,
        cx + r * 0.06, cy + r * 0.06, r * 1.02
      );
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.58, '#f4f0e8');
      grad.addColorStop(0.86, '#dfd8ca');
      grad.addColorStop(1, '#bfb5a4');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // Faint shell contour rim
      ctx.strokeStyle = 'rgba(130, 118, 100, 0.42)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    ctx.restore();
  }
}
