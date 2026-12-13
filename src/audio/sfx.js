// 台球实录随单文件游戏内嵌，首次操作时解码一次。来源和剪辑说明见 assets/SOURCES.md。
import { collectImpacts, impactVoices } from './impacts.js';
import cueSoft from './assets/cue-soft.wav';
import cue from './assets/cue.wav';
import cueHard from './assets/cue-hard.wav';
import ballSoft from './assets/ball-soft.wav';
import ball from './assets/ball.wav';
import ballHard from './assets/ball-hard.wav';
import rack from './assets/rack.wav';
import rail from './assets/rail.wav';
import pocket from './assets/pocket.wav';

const samples = { cueSoft, cue, cueHard, ballSoft, ball, ballHard, rack, rail, pocket };
const VOLUME = 0.88;

export class Sfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.buffers = {};
    this.lastRack = -Infinity;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC({ latencyHint: 'interactive' });
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : VOLUME;
    this.master.connect(ctx.destination);

    // 留出单次撞击的起音，只压住密集碰撞叠加的峰值。
    this.mix = ctx.createDynamicsCompressor();
    this.mix.threshold.value = -6;
    this.mix.knee.value = 5;
    this.mix.ratio.value = 10;
    this.mix.attack.value = 0.001;
    this.mix.release.value = 0.09;
    this.mix.connect(this.master);

    this.ready = Promise.all(Object.entries(samples).map(async ([key, bytes]) => {
      try {
        this.buffers[key] = await ctx.decodeAudioData(bytes.slice().buffer);
      } catch (error) {
        console.warn('无法解码台球音效', key, error);
      }
    }));
    this.startRoll();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : VOLUME, this.ctx.currentTime, 0.002);
  }

  // 同一渲染帧内也可能有多次碰撞。用物理时间差在音频时钟上排列这些声音。
  playEvents(events, panAt) {
    if (!this.ctx || this.muted) return;
    const impacts = collectImpacts(events);
    if (!impacts.length) return;
    const start = this.ctx.currentTime;
    for (const e of impacts) {
      if (e.type === 'strike') this.lastRack = -Infinity;
      // 开球录音已包含第一簇碰撞，跨物理步的余震不要重复播放整段。
      if (e.type === 'rack') {
        if (e.time - this.lastRack < 0.04) continue;
        this.lastRack = e.time;
      }
      const when = start + (e.time - impacts[0].time);
      const pan = panAt(e.x, e.z);
      const gain = e.type === 'bb' && e.time - this.lastRack < 0.04 ? 0.22 : 1;
      this.play(e, when, pan, gain);
    }
  }

  play(event, when, pan, gain = 1) {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const voices = impactVoices(event);
    const rate = 0.985 + Math.random() * 0.03;
    this.ready.then(() => {
      if (this.muted || ctx.currentTime - when > 0.12) return;
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(this.mix);
      for (const voice of voices) {
        const buffer = this.buffers[voice.key];
        if (!buffer) continue;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = rate * (voice.rate ?? 1);
        const volume = ctx.createGain();
        volume.gain.value = voice.gain * gain;
        src.connect(volume).connect(panner);
        src.start(when);
      }
    });
  }

  // 非法摆位的轻提示，沿用低音量的撞库声。
  cushion(speed) {
    if (this.ctx) this.play({ type: 'cushion', speed }, this.ctx.currentTime, 0);
  }

  startRoll() {
    const ctx = this.ctx;
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    this.noise = noise;
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    this.rollFilter = ctx.createBiquadFilter();
    this.rollFilter.type = 'bandpass';
    this.rollFilter.Q.value = 0.82;
    this.rollGain = ctx.createGain();
    this.rollGain.gain.value = 0;
    src.connect(this.rollFilter).connect(this.rollGain).connect(this.mix);
    src.start();
  }

  // 使用短噪声包络合成脚步、衣物及运杆摩擦，限制高采样率鼠标的发声频率。
  motion(kind) {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;
    if (kind === 'slide' && now < this.nextSlide) return;
    if (kind === 'slide') this.nextSlide = now + 0.07;
    const [hz, volume, duration] = kind === 'step' ? [112, 0.32, 0.14]
      : kind === 'cloth' ? [1040, 0.04, 0.32] : [1850, 0.013, 0.095];
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = hz * (0.93 + 0.14 * Math.random());
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(volume, now + duration * 0.17);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(band).connect(gain).connect(this.mix);
    source.start(now, Math.random(), duration);
  }

  setRoll(level) {
    if (!this.ctx || this.rollLevel === level) return;
    this.rollLevel = level;
    const now = this.ctx.currentTime;
    this.rollFilter.frequency.setTargetAtTime(135 + 225 * level, now, 0.055);
    this.rollGain.gain.setTargetAtTime(0.032 * level, now, 0.045);
  }
}
