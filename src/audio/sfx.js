// 合成音效：全部用 Web Audio 现场生成（振荡器 + 滤波噪声），不依赖任何音频文件。

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noise = null;
    this.rollGain = null;
    this.muted = false;
  }

  // 浏览器要求由用户手势启动音频上下文
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    let ctx;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // 球在台呢上滚动的持续沙沙声
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 380;
    bp.Q.value = 0.5;
    this.rollGain = ctx.createGain();
    this.rollGain.gain.value = 0;
    src.connect(bp);
    bp.connect(this.rollGain);
    this.rollGain.connect(this.master);
    src.start();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.85;
  }

  tone(type, f0, f1, dur, gain, delay = 0) {
    const ctx = this.ctx;
    if (!ctx || this.muted || gain < 0.0005) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  burst(filter, freq, q, dur, gain, delay = 0) {
    const ctx = this.ctx;
    if (!ctx || this.muted || gain < 0.0005) return;
    const t = ctx.currentTime + delay;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(this.master);
    s.start(t, Math.random() * 0.6, dur + 0.05);
  }

  // 皮头击打母球
  strike(speed) {
    const g = clamp(speed / 8, 0.08, 1);
    this.tone('triangle', 640, 380, 0.05, 0.5 * g);
    this.burst('bandpass', 2300, 1.2, 0.035, 0.55 * g);
  }

  // 球与球相撞：清脆的“啪”
  ballHit(speed) {
    const g = Math.pow(clamp(speed / 5, 0.02, 1), 0.75);
    const f = 2000 + Math.random() * 500;
    this.tone('sine', f, f * 0.96, 0.055, 0.6 * g);
    this.tone('sine', f * 1.52, f * 1.5, 0.03, 0.3 * g);
    this.burst('highpass', 3600, 0.7, 0.012, 0.5 * g);
  }

  // 球撞库：低沉的“咚”
  cushion(speed) {
    const g = Math.pow(clamp(speed / 4, 0.03, 1), 0.8);
    this.tone('sine', 150, 72, 0.13, 0.75 * g);
    this.burst('lowpass', 620, 0.7, 0.07, 0.5 * g);
  }

  // 落袋：闷响 + 袋口里滚动的两下
  pocket(speed) {
    const g = clamp(0.4 + speed / 6, 0.4, 1);
    this.tone('sine', 115, 52, 0.22, 0.6 * g);
    this.burst('bandpass', 1300, 2, 0.05, 0.5 * g, 0.05);
    this.burst('bandpass', 900, 2, 0.07, 0.35 * g, 0.14);
  }

  // 球落在石板上（跳球）
  table(speed) {
    const g = clamp(speed / 3, 0.05, 1);
    this.tone('sine', 190, 90, 0.09, 0.5 * g);
    this.burst('lowpass', 900, 0.7, 0.04, 0.3 * g);
  }

  // 滚动声随场上球速变化
  setRoll(level) {
    if (!this.rollGain) return;
    this.rollGain.gain.setTargetAtTime(clamp(level, 0, 1) * 0.11, this.ctx.currentTime, 0.06);
  }
}
