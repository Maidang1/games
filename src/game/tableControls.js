// 第一人称的输入边界。只在画布占用鼠标时接收相对位移，Tab 让出光标给 HUD。
import { FirstPersonController, solveBridge } from './firstPerson.js';
import { REST_GAP } from './stroke.js';
import { computeStrike } from '../physics/cue.js';
import { BALL_RADIUS as R } from '../physics/constants.js';

export class TableControls extends FirstPersonController {
  constructor(game) {
    super();
    this.game = game;
    this.cursor = false;
    const canvas = game.canvas;
    document.addEventListener('mousemove', e => {
      if (document.pointerLockElement === canvas && this.enabled)
        this.motion(e.movementX, e.movementY, e.timeStamp);
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === canvas) {
        if (!this.enabled) document.exitPointerLock();
        return;
      }
      if (this.enabled && !this.fallback) game.openMenu();
    });
    document.addEventListener('pointerlockerror', () => this.useFallback());
    canvas.addEventListener('pointercancel', () => this.cancel());
    canvas.addEventListener('mousedown', e => {
      if (this.enabled && e.button === 2 && this.stroke.active) this.cancel();
    });
  }

  get enabled() {
    const g = this.game;
    return g.firstPerson && !g.inMenu && !g.hud.helpOpen && !this.cursor && !g.match.isOver;
  }

  get human() {
    const g = this.game;
    return !g.isAI() && g.match.state === 'aiming' && !g.stroke;
  }

  useFallback() {
    if (!this.enabled || document.pointerLockElement === this.game.canvas) return;
    this.fallback = true;
    this.hint();
  }

  engage() {
    this.cursor = false;
    document.body.classList.remove('cursor');
    if (!this.enabled) return;
    this.fallback = false;
    const canvas = this.game.canvas;
    if (document.pointerLockElement === canvas) return;
    if (!canvas.requestPointerLock || !navigator.userActivation?.isActive) return this.useFallback();
    try {
      canvas.requestPointerLock()?.catch(() => this.useFallback());
    } catch {
      this.useFallback();
    }
  }

  release() {
    this.cancel();
    this.cursor = true;
    this.game.keys.clear();
    document.body.classList.toggle('cursor', this.game.firstPerson);
    if (document.pointerLockElement === this.game.canvas) document.exitPointerLock();
  }

  cancel() {
    this.stroke.cancel();
    this.dragLook = null;
    this.game.guideDirty = true;
    this.hint();
  }

  hint() {
    const g = this.game;
    if (!g.firstPerson) return;
    const look = this.fallback ? '右键拖动环顾' : '鼠标环顾';
    let hint;
    if (this.cursor) hint = 'Tab 或点击球台继续';
    else if (g.isAI()) hint = '电脑回合 · 可自由走动观察';
    else if (this.shot || g.match.state === 'simulating') hint = '';
    else if (g.match.state === 'placing') {
      const zone = g.match.ballInHand === 'kitchen' ? '开球区' : '自由球';
      hint = zone + ' · ' + look + ' · 将白点对准台面，左键摆球';
    } else if (this.phase === 'standing' || this.phase === 'rising')
      hint = 'WASD 走位 · ' + look + ' · 左键俯身 · Tab 操作面板';
    else if (this.support?.error) hint = this.support.error + ' · 右键起身';
    else if (this.stroke.active) hint = '前后试杆 · 向前推至触球 · 松手取消';
    else if (g.keys.has('KeyG')) hint = '预测线按 45% 参考力度绘制';
    else hint = (this.fallback ? '右键拖动瞄准' : '左右瞄准') + ' · 按住左键后拉再前推 · 按住 G 预览 · 右键起身';
    g.hud.setHint(hint);
  }

  refresh() {
    const g = this.game;
    if (!this.human || this.shot || this.phase === 'standing') return;
    this.support = solveBridge(g.world.balls[0], g.world.balls, g.aim);
    g.hud.setElevation(Math.round((this.support.elevation ?? g.aim.elevation) * 180 / Math.PI));
    this.hint();
    g.guideDirty = true;
  }

  rotate(delta) {
    if (this.phase !== 'aiming' || this.stroke.active || !this.human) return;
    const limited = this.turn(this.game.aim, delta);
    if (limited && !this.atLimit)
      this.game.hud.toast('已到站位边缘，右键起身换个角度', 'ok', 1400);
    this.atLimit = limited;
    this.refresh();
  }

  frame(dt) {
    const g = this.game;
    const phase = this.phase;
    if (!g.inMenu && !g.hud.helpOpen) this.tick(dt);
    if (this.enabled) {
      if (this.walk(g.keys, dt)) g.sfx.motion('step');
      if (this.human && this.phase === 'aiming' && !this.stroke.active) g.handleKeys(dt);
    }
    if (phase !== this.phase) {
      if (this.phase === 'standing') g.hud.setElevation(Math.round(g.aim.elevation * 180 / Math.PI));
      this.hint();
      g.guideDirty = true;
    }
    this.eyes = this.camera(g.world.balls[0], g.aim);
    if (g.inMenu && g.hud.el.resume.classList.contains('hidden')) {
      this.eyes = { x: -1.7, z: 0.48, y: 0.6, pitch: 0.34, yaw: -0.42, fov: 50, bob: 0 };
    }
    g.view.setEyes(this.eyes);
  }

  down(e) {
    const g = this.game;
    if (g.inMenu || g.hud.helpOpen || g.match.isOver) return;
    if (this.cursor) {
      if (e.button === 0) {
        this.engage();
        this.hint();
      }
      return;
    }
    if (e.button === 2) {
      if (this.stroke.active) this.cancel();
      else if (this.fallback) {
        this.dragLook = { x: e.clientX, y: e.clientY, moved: false };
        g.canvas.setPointerCapture(e.pointerId);
      } else this.leaveAim();
      return;
    }
    if (e.button !== 0 || g.isAI() || this.dragLook) return;
    if (g.match.state === 'placing' && this.phase === 'standing') {
      this.place();
      g.confirmPlacement();
      this.hint();
    } else if (this.human && this.phase === 'standing') {
      const error = this.address(g.world.balls[0], g.aim);
      if (error) return g.hud.toast(error, 'ok', 1600);
      this.atLimit = false;
      this.refresh();
      g.sfx.motion('cloth');
    } else if (this.human && this.phase === 'aiming' && !this.support?.error) {
      this.stroke.begin(e.timeStamp, this.support.limit);
      if (this.fallback) g.canvas.setPointerCapture(e.pointerId);
      this.hint();
    }
  }

  move(e) {
    if (!this.fallback || !this.enabled) return;
    if (this.dragLook) {
      const d = this.dragLook;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 2) d.moved = true;
    }
    if (this.dragLook || this.stroke.active) this.motion(e.movementX, e.movementY, e.timeStamp);
  }

  up(e) {
    if (this.dragLook && (e.button === 2 || e.buttons === 0)) {
      if (!this.dragLook.moved) this.leaveAim();
      this.dragLook = null;
    }
    if (this.stroke.active && (e.button === 0 || e.buttons === 0)) this.stroke.cancel();
    this.hint();
  }

  leaveAim() {
    if (this.phase !== 'aiming' && this.phase !== 'lowering') return;
    this.rise();
    this.game.guideDirty = true;
    this.hint();
    this.game.sfx.motion('cloth');
    this.hint();
  }

  motion(dx, dy, time) {
    const g = this.game;
    if (this.phase === 'standing') this.look(dx, dy);
    if (!this.human || this.phase !== 'aiming') return;
    if (!this.stroke.active) {
      const fine = g.keys.has('ShiftLeft') || g.keys.has('ShiftRight');
      if (dx) this.rotate(dx * (fine ? 0.00016 : 0.0016));
      return;
    }
    const power = this.stroke.move(dy, time);
    if (power === null) {
      if (Math.abs(dy) > 2) g.sfx.motion('slide');
      return;
    }

    const cue = g.world.balls[0];
    const strike = computeStrike({ ...g.aim, power, elevation: this.support.elevation });
    g.shooterName = g.match.currentPlayer.name;
    if (!g.match.shoot(strike)) return;
    this.followThrough(cue, power);
    g.handleEvents();
    g.guide.hide();
    g.hud.setPracticeActions(false, false);
    g.hud.flashPower(power);
    this.hint();
  }

  place() {
    const g = this.game;
    const { x, y, z, pitch, yaw } = this.camera(g.world.balls[0], g.aim);
    const distance = (y - R) / Math.tan(pitch);
    const px = x + distance * Math.cos(yaw), pz = z + distance * Math.sin(yaw);
    const ok = pitch > 0 && g.match.canPlaceCue(px, pz);
    g.placePreview = ok ? { x: px, z: pz, ok } : null;
    g.balls.cueOverride = g.placePreview;
    g.hud.setReticle(ok);
  }

  render() {
    const g = this.game;
    const playing = this.human && this.phase !== 'standing' && !this.support?.error;
    const pose = playing || this.shot ? this.support : null;
    // 原地送杆，母球滚动后手架和杆头仍留在触球的位置。
    let pull = this.stroke.active ? this.stroke.pull : REST_GAP;
    if (this.shot) {
      const { pose: p } = this.support;
      // 高杆尾送杆不能继续穿入台呢。
      const clearance = (R + p.contactY - 0.006) / Math.max(0.001, -p.fy);
      pull = -Math.min(1, this.shot.time / 0.12) * Math.min(clearance, 0.025 + this.shot.power * 0.095);
    }
    g.arms.update(this.eyes, this.weight, this.shot ?? g.world.balls[0], pose, pull);
  }
}
