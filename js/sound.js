/**
 * 幽玄囲碁 — Web Audio API 碁石打音シンセサイザー
 * 外部音声ファイル不要で、本榧の碁盤に那智黒・蛤石を打つリアルな「パチッ」音を合成します。
 */

const STORAGE_KEY = 'yugen_igo_sound_enabled_v1';

export class GoSound {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === '0') this.enabled = false;
    } catch (_) {}
  }

  isEnabled() {
    return this.enabled;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    try {
      localStorage.setItem(STORAGE_KEY, this.enabled ? '1' : '0');
    } catch (_) {}
  }

  toggle() {
    this.setEnabled(!this.enabled);
    if (this.enabled) this.playStone(0);
    return this.enabled;
  }

  _ensureContext() {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Authentic wooden Go stone placement sound
   */
  playStone(capturedCount = 0) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitchJitter = 0.94 + Math.random() * 0.12;

    // 1. Crisp stone-on-wood impact transient (short filtered noise burst)
    const clickLen = Math.floor(ctx.sampleRate * 0.022);
    const noiseBuf = ctx.createBuffer(1, clickLen, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < clickLen; i++) {
      const env = Math.pow(1 - i / clickLen, 2.8);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650 * pitchJitter, now);
    bp.Q.setValueAtTime(1.4, now);

    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.42, now);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);

    noise.connect(bp);
    bp.connect(clickGain);
    clickGain.connect(ctx.destination);
    noise.start(now);

    // 2. Warm hollow kaya-board wooden body resonance
    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(340 * pitchJitter, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(145 * pitchJitter, now + 0.065);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.28, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(ctx.destination);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.08);

    // 3. Sharp high stone clack overtone
    const hiOsc = ctx.createOscillator();
    hiOsc.type = 'sine';
    hiOsc.frequency.setValueAtTime(2450 * pitchJitter, now);
    hiOsc.frequency.exponentialRampToValueAtTime(980 * pitchJitter, now + 0.015);

    const hiGain = ctx.createGain();
    hiGain.gain.setValueAtTime(0.14, now);
    hiGain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);

    hiOsc.connect(hiGain);
    hiGain.connect(ctx.destination);
    hiOsc.start(now);
    hiOsc.stop(now + 0.02);

    // 4. Subtle stone-bowl clink when stones are captured
    if (capturedCount > 0) {
      const clinks = Math.min(3, capturedCount);
      for (let i = 0; i < clinks; i++) {
        this._playClink(ctx, now + 0.075 + i * 0.055, 1 + i * 0.08);
      }
    }
  }

  _playClink(ctx, atTime, pitchMul) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(3100 * pitchMul, atTime);
    osc.frequency.exponentialRampToValueAtTime(1850 * pitchMul, atTime + 0.032);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, atTime);
    g.gain.exponentialRampToValueAtTime(0.001, atTime + 0.036);

    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(atTime);
    osc.stop(atTime + 0.04);
  }

  playPass() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(290, now + 0.09);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playGameEnd() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = [523.25, 659.25, 783.99];
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.09;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.45);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }
}
