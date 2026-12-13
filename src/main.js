// 游戏主控：把物理、规则、电脑对手、渲染、输入、音效与 HUD 串起来。

import { World, MOVING, POCKETED, OFF_TABLE } from './physics/world.js';
import { computeStrike } from './physics/cue.js';
import { predictShot } from './physics/predict.js';
import { HX, HZ, RAIL_TOP } from './physics/table.js';
import { BALL_RADIUS as R, MAX_TIP_OFFSET } from './physics/constants.js';
import { mulberry32 } from './physics/rack.js';
import { Match } from './game/match.js';
import { PoolAI } from './game/ai.js';
import { GROUP_NAME, ballsOnTable } from './game/rules.js';
import { View, VIEW_PRESETS } from './render/view.js';
import { createTable } from './render/tableMesh.js';
import { BallView } from './render/balls.js';
import { CueView, MAX_PULL } from './render/cueStick.js';
import { Guide } from './render/guide.js';
import { Sfx } from './audio/sfx.js';
import { Hud } from './ui/hud.js';
import { TableControls } from './game/tableControls.js';
import { PlayerArms } from './render/playerArms.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const PULL_PX = 230; // 拖动这么多像素算满力
const AIM_HINT = '移动鼠标瞄准 · 按住左键向后拖动蓄力，松开击球';
const AIM_HINT_CUE = '杆后视角：左右移动鼠标转瞄准角 · 向下拖动蓄力，松开击球';
const onTable = (b) => b.state !== POCKETED && b.state !== OFF_TABLE;

class Game {
  constructor() {
    this.hud = new Hud({
      onStart: (o) => this.startGame(o),
      onResume: () => this.resume(),
      onAgain: () => this.startGame(this.lastOptions),
      onMenu: () => this.openMenu(),
      onTip: (x, y) => { if (this.canAdjust) this.setTip(x, y); },
      onElev: (deg) => { if (this.canAdjust) this.setElevation(deg); },
      onPracticeSetup: (retry) => this.setupPractice(retry),
      onView: () => this.cycleView(),
      onMute: () => this.toggleMute(),
    });

    this.canvas = document.getElementById('stage');
    try {
      this.view = new View(this.canvas);
    } catch (err) {
      console.error(err);
      this.hud.fatal('无法初始化 WebGL，请使用支持硬件加速的现代浏览器（Chrome / Edge / Firefox / Safari）。');
      return;
    }

    // 取景时避开 HUD：按顶栏与底部面板的实际位置计算
    this.view.insets = () => {
      const top = document.getElementById('topbar').getBoundingClientRect().bottom;
      const bottom = document.getElementById('bottom').getBoundingClientRect().top;
      return { top: top + 10, bottom: Math.max(0, window.innerHeight - bottom) + 10 };
    };

    this.world = new World();
    this.match = new Match(this.world);
    this.view.scene.add(createTable(this.world.table));
    this.balls = new BallView(this.view.scene);
    this.cue = new CueView();
    this.view.scene.add(this.cue.group);
    this.guide = new Guide();
    this.view.scene.add(this.guide.group);
    this.sfx = new Sfx();
    this.arms = new PlayerArms(this.view.scene);
    this.fp = new TableControls(this);

    this.aim = { dirX: 1, dirZ: 0, tipX: 0, tipY: 0, elevation: 0, power: 0 };
    this.mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    this.aimMouseX = this.mouse.x; // 杆后视角靠鼠标相对位移瞄准，单独记一份位置
    this.keys = new Set();
    this.drag = null; // 鼠标拖动蓄力
    this.spaceCharge = false; // 空格蓄力
    this.orbiting = null; // 右键 / 中键拖动视角
    this.stroke = null; // 出杆动画
    this.cueFade = 0;
    this.ai = null; // 电脑回合状态
    this.poolAI = null;
    this.placePreview = null;
    this.shooterName = '';
    this.inMenu = true;
    this.guideDirty = true;
    this.lastOptions = { mode: '8ball', vs: 'ai', level: 'medium' };
    this.last = performance.now();

    this.bindInput();
    this.startGame(this.lastOptions, true);
    this.hud.setView(VIEW_PRESETS.find((p) => p.id === this.view.preset)?.name || '');
    this.hud.showMenu(false);
    requestAnimationFrame(this.frame);
  }

  // ------------------------------------------------------------------ 对局流程

  get firstPerson() {
    return this.view.preset === 'first';
  }

  get canAdjust() {
    return !this.inMenu && !this.isAI() && this.match.state === 'aiming' && !this.stroke &&
      (!this.firstPerson || (!this.fp.stroke.active && !this.fp.shot));
  }

  startGame(opts, background = false) {
    this.lastOptions = opts;
    const practice = opts.mode === 'practice';
    const vsAI = !practice && opts.vs === 'ai';
    const players = practice
      ? [{ name: '玩家', ai: false }]
      : [{ name: vsAI ? '玩家' : '玩家 1', ai: false }, { name: vsAI ? '电脑' : '玩家 2', ai: vsAI }];
    const seed = (Math.random() * 0x7fffffff) | 0;
    this.match.start({
      mode: opts.mode,
      players,
      seed,
    });
    this.poolAI = vsAI ? new PoolAI(opts.level, mulberry32(seed ^ 0x9e3779b9)) : null;
    this.balls.reset(this.world);

    this.aim = { dirX: 1, dirZ: 0, tipX: 0, tipY: 0, elevation: 0, power: 0 };
    this.drag = null;
    this.spaceCharge = false;
    this.stroke = null;
    this.ai = null;
    this.placePreview = null;
    this.cueFade = 0;
    this.inMenu = background;
    this.hud.setTip(0, 0);
    this.hud.setElevation(0);
    this.hud.setPower(0);
    this.hud.setPlayers(this.match.players, opts.mode);
    this.hud.clearToast();
    this.hud.hideResult();
    this.hud.hideMenu();
    this.guide.setPlaceArea(null);
    this.fp.reset();
    this.setView('first');
    this.beginTurn();
  }

  openMenu() {
    this.inMenu = true;
    this.fp.release();
    this.cancelCharge();
    this.guide.hide();
    this.cue.hide();
    this.hud.showMenu(this.match.state !== 'over');
  }

  resume() {
    this.inMenu = false;
    this.hud.hideMenu();
    if (this.firstPerson) {
      this.fp.engage();
      this.fp.hint();
    }
    this.guideDirty = true;
  }

  isAI() {
    return !!this.match.currentPlayer?.ai;
  }

  beginTurn() {
    const m = this.match;
    const legal = m.legalTargets();
    this.hud.setTurn({ turn: m.turn, legal, onTable: ballsOnTable(this.world), rules: m.rules,
      state: m.state, shotCount: m.shotCount, canRetry: !!m.practiceLayout });
    this.guideDirty = true;
    this.aim.power = 0;
    this.hud.setPower(0);

    if (m.state === 'over') {
      this.fp.release();
      this.guide.hide();
      this.cue.hide();
      const w = m.players[m.rules.winner];
      this.hud.showResult(`${w.name} 获胜`, m.result?.reason || '');
      return;
    }
    if (this.isAI()) {
      this.ai = { phase: 'wait', t: 0.7 };
      this.guide.hide();
      this.hud.setHint(`${m.currentPlayer.name} 思考中…`);
      this.fp.hint();
      return;
    }
    this.ai = null;
    if (m.state === 'placing') {
      this.hud.setHint(
        m.ballInHand === 'kitchen'
          ? '开球：移动鼠标摆放母球，单击确定'
          : '自由球：移动鼠标摆放母球，单击确定',
      );
    } else {
      this.hud.setHint(this.aimHint());
    }
    this.fp.hint();
  }

  aimHint() {
    return this.view.preset === 'cue' ? AIM_HINT_CUE : AIM_HINT;
  }

  setupPractice(retry) {
    if (this.inMenu || this.stroke) return;
    const changed = retry ? this.match.retryPracticeShot() : this.match.repositionPracticeCue();
    if (!changed) return;
    this.fp.stand();
    this.hud.setReticle(null);
    this.cancelCharge();
    this.placePreview = null;
    this.balls.cueOverride = null;
    this.guide.setPlaceArea(null);
    this.hud.clearToast();
    this.beginTurn();
  }

  onShotEnd(res) {
    for (const n of res.respot) this.balls.clearAnim(n);
    this.balls.clearAnim(0);
    const text = this.describe(res);
    if (text) this.hud.toast(text, res.foul ? 'foul' : 'ok');
    this.beginTurn();
  }

  describe(res) {
    if (res.over) return '';
    const m = this.match;
    const potted = res.pocketed.filter((n) => n > 0);
    const pot = potted.length ? `打进 ${potted.join('、')} 号` : '';
    if (m.mode === 'practice') {
      if (res.ballInHand) return '请重新摆放母球';
      return res.respot.length ? `${pot || '目标球出台'}，目标球已放回球台` : '';
    }
    if (res.foul) {
      return `犯规：${res.foulText}${pot ? `，${pot}` : ''} → ${m.players[m.turn].name} 自由球`;
    }
    let s = res.groupAssigned
      ? `${this.shooterName} 定组为${GROUP_NAME[res.groupAssigned]}${pot ? `，${pot}` : ''}`
      : pot || '没有进球';
    s += res.turnChange ? '，换人' : '，继续击球';
    return s;
  }

  // ------------------------------------------------------------------ 每帧更新

  frame = (now) => {
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    if (this.firstPerson) this.fp.frame(dt);
    this.view.setFollow(this.followTarget());
    this.view.setOverview(this.match.state === 'placing');
    this.view.update(dt);
    this.update(dt);
    this.view.render();
    requestAnimationFrame(this.frame);
  };

  // 杆后视角要跟随的目标：瞄准阶段跟着母球与瞄准方向，其余阶段保持机位不动
  followTarget() {
    if (this.inMenu || this.view.preset !== 'cue' || this.match.state !== 'aiming') return null;
    const cue = this.world.balls[0];
    return { x: cue.x, z: cue.z, dirX: this.aim.dirX, dirZ: this.aim.dirZ };
  }

  update(dt) {
    const m = this.match;
    if (!this.inMenu && !this.hud.helpOpen) {
      if (m.state === 'simulating') {
        this.world.step(dt);
        this.handleEvents();
        const res = m.poll();
        if (res) this.onShotEnd(res);
      }
      this.updateStroke(dt);
      if (m.state === 'placing' || m.state === 'aiming') {
        if (this.isAI()) this.updateAI(dt);
        else this.updateHuman(dt);
      }
      if (this.guideDirty) this.refreshGuide();
    }
    this.balls.sync(dt);
    this.updateCue(dt);
    if (this.firstPerson) this.fp.render();
    this.updateRollSound();
  }

  handleEvents() {
    const evs = this.world.events;
    if (!evs.length) return;
    // 以当前机位的画面左右为准，旋转视角后声像也跟着变化。
    this.sfx.playEvents(evs, (x, z) => {
      const screen = this.view.project(x, R, z);
      return clamp((screen.x / window.innerWidth - 0.5) * 1.4, -0.78, 0.78);
    });
    for (const e of evs) {
      if (e.type === 'pocket') this.balls.pocket(e.ball, this.world.table.pockets[e.pocket]);
      else if (e.type === 'offtable') this.balls.offTable(e.ball);
    }
    evs.length = 0;
  }

  updateRollSound() {
    let v = 0;
    if (!this.inMenu && this.match.state === 'simulating') {
      for (const b of this.world.balls) if (b.state === MOVING && !b.airborne) v += b.speed;
    }
    this.sfx.setRoll(clamp(v / 8, 0, 1));
  }

  // ------------------------------------------------------------------ 玩家操作

  updateHuman(dt) {
    const m = this.match;
    if (this.firstPerson) {
      if (m.state === 'placing' && this.fp.phase === 'standing' && this.fp.enabled) this.fp.place();
      return;
    }
    if (m.state === 'placing') {
      this.cue.hide();
      this.guide.hide();
      this.updatePlacing();
      return;
    }
    this.balls.cueOverride = null;
    this.handleKeys(dt);
    // 杆后视角的相机跟着瞄准方向转，瞄准改由鼠标相对位移驱动（见 bindInput）
    if (!this.drag && !this.spaceCharge && !this.stroke && this.view.preset !== 'cue') {
      this.aimFromMouse();
    }
    if (this.spaceCharge) {
      this.aim.power = Math.min(1, this.aim.power + dt * 0.8);
      this.hud.setPower(this.aim.power);
      this.guideDirty = true;
    }
  }

  aimFromMouse() {
    const hit = this.view.raycast(this.mouse.x, this.mouse.y, R);
    if (!hit) return;
    const cue = this.world.balls[0];
    const dx = hit.x - cue.x;
    const dz = hit.z - cue.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.03) return;
    this.aim.dirX = dx / d;
    this.aim.dirZ = dz / d;
    this.guideDirty = true;
  }

  rotateAim(delta) {
    if (this.firstPerson) return this.fp.rotate(delta);
    const c = Math.cos(delta);
    const s = Math.sin(delta);
    const { dirX, dirZ } = this.aim;
    this.aim.dirX = dirX * c - dirZ * s;
    this.aim.dirZ = dirX * s + dirZ * c;
    this.guideDirty = true;
  }

  handleKeys(dt) {
    const k = this.keys;
    if (k.has('ArrowLeft')) this.rotateAim(-dt * (k.has('ShiftLeft') || k.has('ShiftRight') ? 0.006 : 0.05));
    if (k.has('ArrowRight')) this.rotateAim(dt * (k.has('ShiftLeft') || k.has('ShiftRight') ? 0.006 : 0.05));
  }

  setTip(x, y) {
    // 皮头偏移不能超出可击打范围（超出即滑杆）
    const m = Math.hypot(x, y);
    if (m > MAX_TIP_OFFSET) {
      x *= MAX_TIP_OFFSET / m;
      y *= MAX_TIP_OFFSET / m;
    }
    this.aim.tipX = x;
    this.aim.tipY = y;
    this.hud.setTip(x, y);
    if (this.firstPerson) {
      this.fp.refresh();
      this.hud.flashTip();
    }
    this.guideDirty = true;
  }

  nudgeTip(dx, dy) {
    if (this.inMenu || this.isAI() || this.match.state !== 'aiming') return;
    this.setTip(this.aim.tipX + dx, this.aim.tipY + dy);
  }

  setElevation(deg) {
    deg = clamp(Math.round(deg), 0, 75);
    this.aim.elevation = (deg * Math.PI) / 180;
    this.hud.setElevation(deg);
    if (this.firstPerson) {
      this.fp.refresh();
      this.hud.flashTip();
    }
    this.guideDirty = true;
  }

  updatePlacing() {
    const m = this.match;
    const hit = this.view.raycast(this.mouse.x, this.mouse.y, R);
    if (!hit) return;
    const lim = R + 0.004;
    let x = clamp(hit.x, -HX + lim, HX - lim);
    const z = clamp(hit.z, -HZ + lim, HZ - lim);
    if (m.ballInHand === 'kitchen') x = Math.min(x, -HX / 2);
    const ok = m.canPlaceCue(x, z);
    this.placePreview = { x, z, ok };
    if (ok) m.moveCue(x, z);
    this.balls.cueOverride = { x, z, ok };
    this.guide.setPlaceArea(m.ballInHand === 'kitchen' ? [-HX, -HX / 2] : [-HX, HX]);
  }

  confirmPlacement() {
    const p = this.placePreview;
    if (!p || !p.ok || !this.match.placeCue(p.x, p.z)) {
      this.sfx.cushion(0.4);
      return;
    }
    this.balls.cueOverride = null;
    this.hud.setReticle(null);
    this.guide.setPlaceArea(null);
    this.placePreview = null;
    this.hud.setHint(this.aimHint());
    if (this.match.mode === 'practice') this.hud.setPracticeActions(true, !!this.match.practiceLayout);
    this.guideDirty = true;
  }

  // 拖动蓄力：鼠标沿“出杆反方向”拖得越远，力度越大
  updateDrag(x, y) {
    const d = this.drag;
    const cue = this.world.balls[0];
    const p0 = this.view.project(cue.x, R, cue.z);
    const p1 = this.view.project(cue.x + this.aim.dirX * 0.4, R, cue.z + this.aim.dirZ * 0.4);
    let bx = p0.x - p1.x;
    let by = p0.y - p1.y;
    const len = Math.hypot(bx, by);
    if (len < 4) {
      bx = 0;
      by = 1;
    } else {
      bx /= len;
      by /= len;
    }
    const pull = (x - d.x) * bx + (y - d.y) * by;
    d.power = clamp(pull / PULL_PX, 0, 1);
    this.aim.power = d.power;
    this.hud.setPower(d.power);
    this.guideDirty = true;
  }

  cancelCharge() {
    this.drag = null;
    this.spaceCharge = false;
    if (!this.stroke && !this.isAI()) {
      this.aim.power = 0;
      this.hud.setPower(0);
    }
  }

  // ------------------------------------------------------------------ 出杆

  // 杆尾要越过木框：母球离库边越近，杆尾抬得越高。
  // 这只是球杆的外观姿态，击球参数仍按玩家选择的抬杆角度计算。
  cueElevation(cue, dirX, dirZ, elev) {
    const bx = -dirX;
    const bz = -dirZ;
    let t = Infinity;
    if (bx > 1e-6) t = Math.min(t, (HX - cue.x) / bx);
    if (bx < -1e-6) t = Math.min(t, (-HX - cue.x) / bx);
    if (bz > 1e-6) t = Math.min(t, (HZ - cue.z) / bz);
    if (bz < -1e-6) t = Math.min(t, (-HZ - cue.z) / bz);
    if (!Number.isFinite(t)) return elev;
    const need = Math.atan((RAIL_TOP + 0.012 - R) / Math.max(t + 0.05, 1e-3));
    return Math.max(elev, Math.min(need, 0.87));
  }

  // 球杆姿态（皮头位置与杆身方向）
  cuePose(a) {
    const cue = this.world.balls[0];
    return computeStrike({
      dirX: a.dirX,
      dirZ: a.dirZ,
      power: Math.max(a.power, 0.05),
      tipX: a.tipX,
      tipY: a.tipY,
      elevation: this.cueElevation(cue, a.dirX, a.dirZ, a.elevation),
    });
  }

  startStroke() {
    const m = this.match;
    if (m.state !== 'aiming' || this.stroke) return;
    const a = this.aim;
    const power = clamp(a.power, 0.02, 1);
    this.shooterName = m.currentPlayer.name;
    if (m.mode === 'practice') this.hud.setPracticeActions(false, false);
    this.stroke = {
      t: 0,
      dur: 0.09 - 0.05 * power,
      pull: 0.03 + power * MAX_PULL,
      strike: computeStrike({
        dirX: a.dirX,
        dirZ: a.dirZ,
        power,
        tipX: a.tipX,
        tipY: a.tipY,
        elevation: a.elevation,
      }),
      pose: this.cuePose(a),
    };
    this.drag = null;
    this.spaceCharge = false;
    this.guide.hide();
  }

  updateStroke(dt) {
    const s = this.stroke;
    if (!s) return;
    s.t += dt;
    const k = Math.min(1, s.t / s.dur);
    this.cue.show();
    this.cue.setPose(this.world.balls[0], s.pose, s.pull * (1 - k * k));
    if (k < 1) return;
    this.stroke = null;
    this.match.shoot(s.strike);
    this.handleEvents(); // 皮头触球的这一帧就发声
    this.cueFade = 0.22;
    this.aim.power = 0;
    this.hud.setPower(0);
  }

  updateCue(dt) {
    if (this.stroke) return;
    if (this.cueFade > 0) {
      this.cueFade -= dt;
      if (this.cueFade <= 0) this.cue.hide();
      return;
    }
    const m = this.match;
    const show =
      !this.inMenu &&
      m.state === 'aiming' &&
      (this.isAI() ? !!this.ai && this.ai.phase === 'aim' : !this.firstPerson);
    if (!show) {
      this.cue.hide();
      return;
    }
    const a = this.aim;
    this.cue.show();
    this.cue.setPose(this.world.balls[0], this.cuePose(a), 0.03 + a.power * MAX_PULL);
  }

  refreshGuide() {
    this.guideDirty = false;
    const m = this.match;
    if (this.inMenu || m.state !== 'aiming' || this.stroke ||
        (this.firstPerson && (!this.fp.enabled || this.fp.phase !== 'aiming' ||
          this.fp.support?.error || !this.keys.has('KeyG')))) {
      this.guide.hide();
      return;
    }
    const a = this.aim;
    // 不蓄力时按中等力度画路线，方便看清会碰到哪颗球；
    // 蓄力时按实际力度画（力度很小时路线会变短，加塞时偏转量也随球速变化）
    const charging = this.drag || this.spaceCharge;
    const strike = computeStrike({
      dirX: a.dirX,
      dirZ: a.dirZ,
      power: this.firstPerson ? 0.45 : charging ? Math.max(a.power, 0.05) : Math.max(a.power, 0.45),
      tipX: a.tipX,
      tipY: a.tipY,
      elevation: this.firstPerson ? this.fp.support.elevation : a.elevation,
    });
    // afterTime 从出杆开始计时，母球滚得远时要留足时间，否则撞后路线会被截掉；
    // 撞后两段路线的长度由 afterDist / targetDist 限制
    const pred = predictShot(this.world, strike, { afterTime: 3, afterDist: 0.6, targetDist: 0.8 });
    const legal = m.legalTargets();
    this.guide.update(pred, pred.target && !legal.includes(pred.target.number));
    this.guide.setTargets(
      legal.map((n) => this.world.balls[n]).filter(onTable),
    );
    this.guide.show();
  }

  // ------------------------------------------------------------------ 电脑回合

  updateAI(dt) {
    const s = this.ai;
    if (!s) return;
    const m = this.match;
    s.t -= dt;
    if (s.phase === 'wait') {
      if (s.t > 0) return;
      const canPlace = m.state === 'placing' ? (x, z) => m.canPlaceCue(x, z) : null;
      let plan;
      try {
        plan = this.poolAI.think(m.world, m.rules, canPlace);
      } catch (err) {
        console.error(err);
        plan = { placement: null, strike: { dirX: 1, dirZ: 0, power: 0.4, tipX: 0, tipY: 0, elevation: 0 } };
      }
      if (m.state === 'placing') this.placeCueForAI(plan.placement);
      const st = plan.strike;
      this.aim = {
        dirX: st.dirX,
        dirZ: st.dirZ,
        tipX: st.tipX,
        tipY: st.tipY,
        elevation: st.elevation,
        power: st.power,
      };
      this.hud.setTip(st.tipX, st.tipY);
      this.hud.setElevation(Math.round((st.elevation * 180) / Math.PI));
      this.hud.setPower(st.power);
      this.guideDirty = true;
      s.phase = 'aim';
      s.t = 0.9;
      return;
    }
    if (s.phase === 'aim' && s.t <= 0) {
      this.ai = null;
      this.startStroke();
    }
  }

  placeCueForAI(placement) {
    const m = this.match;
    const cue = m.world.balls[0];
    const tries = [];
    if (placement) tries.push([placement.x, placement.z]);
    tries.push([cue.x, cue.z]);
    for (let ix = -6; ix <= 6; ix++) {
      for (let iz = -3; iz <= 3; iz++) tries.push([ix * 0.19, iz * 0.19]);
    }
    for (const [x, z] of tries) {
      if (m.canPlaceCue(x, z) && m.placeCue(x, z)) return true;
    }
    // 理论上不会走到这里：母球总在合法位置
    m.state = 'aiming';
    m.ballInHand = null;
    return false;
  }

  // ------------------------------------------------------------------ 输入

  setView(id) {
    this.cancelCharge();
    this.orbiting = null;
    this.keys.clear();
    this.fp.stand();
    this.placePreview = null;
    this.balls.cueOverride = null;
    this.guide.setPlaceArea(null);
    this.hud.setReticle(null);
    document.body.classList.toggle('first', id === 'first');
    if (!this.firstPerson || id !== 'first') this.hud.setElevation(Math.round(this.aim.elevation * 180 / Math.PI));
    this.view.applyPreset(id);
    this.arms.group.visible = this.firstPerson;
    if (this.firstPerson) this.fp.engage();
    else this.fp.release();
    this.hud.setView(VIEW_PRESETS.find((p) => p.id === id)?.name || '');
    if (!this.firstPerson && this.match.state === 'placing') this.hud.setHint('移动鼠标摆放母球，单击确定');
    else if (!this.firstPerson) this.hud.setHint(this.aimHint());
    this.fp.hint();
    this.guideDirty = true;
  }

  cycleView() {
    const i = VIEW_PRESETS.findIndex((p) => p.id === this.view.preset);
    this.setView(VIEW_PRESETS[(i + 1) % VIEW_PRESETS.length].id);
  }

  toggleMute() {
    this.sfx.setMuted(!this.sfx.muted);
    this.hud.setMuted(this.sfx.muted);
  }

  bindInput() {
    const c = this.canvas;
    c.addEventListener('pointermove', (e) => this.onPointerMove(e));
    c.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    // 杆后视角：相机跟着瞄准方向转，用鼠标相对位移来转瞄准角，
    // 避免“鼠标指向 → 相机转动 → 指向跟着变”的反馈。监听整个窗口，
    // 鼠标滑过 HUD 面板时位移也不会丢。
    window.addEventListener('pointermove', (e) => {
      const dx = e.clientX - this.aimMouseX;
      this.aimMouseX = e.clientX;
      if (!dx || e.buttons !== 0 || this.view.preset !== 'cue') return;
      if (this.inMenu || this.isAI() || this.match.state !== 'aiming') return;
      if (this.stroke || this.drag || this.spaceCharge) return;
      const fine = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      this.rotateAim(dx * (fine ? 0.0012 : 0.004));
    });
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.drag || this.spaceCharge) this.cancelCharge();
    });
    // 按住左键拖动时再按右键，浏览器只发 pointermove（多键同按）不发 pointerdown，
    // 所以取消蓄力要靠鼠标事件来捕获
    c.addEventListener('mousedown', (e) => {
      if (e.button === 2 && (this.drag || this.spaceCharge)) this.cancelCharge();
    });
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.firstPerson) return;
        this.view.zoomBy(Math.exp(e.deltaY * 0.0012));
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.onKeyUp(e));
    window.addEventListener('resize', () => this.view.resize());
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.orbiting = null;
      this.cancelCharge();
      if (this.firstPerson && !this.inMenu && !this.match.isOver && !this.hud.helpOpen) this.openMenu();
    });
    document.addEventListener('helpchange', () => {
      if (!this.firstPerson || this.inMenu) return;
      if (this.hud.helpOpen) this.fp.release();
      else this.fp.engage();
      this.fp.hint();
    });
    // 按钮 / 滑条用完后立刻失焦，避免空格键误触发按钮
    document.addEventListener('click', () => document.activeElement?.blur?.());
    document.addEventListener('change', () => document.activeElement?.blur?.());
  }

  onPointerMove(e) {
    if (this.firstPerson) return this.fp.move(e);
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
    const o = this.orbiting;
    if (o) {
      const dx = e.clientX - o.x;
      const dy = e.clientY - o.y;
      o.x = e.clientX;
      o.y = e.clientY;
      if (o.button === 2) this.view.orbitBy(-dx * 0.006, dy * 0.005);
      else this.view.panBy(dx, dy);
      return;
    }
    if (this.drag) this.updateDrag(e.clientX, e.clientY);
  }

  onPointerDown(e) {
    this.sfx.unlock();
    if (this.firstPerson) return this.fp.down(e);
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
    if (e.button === 2 || e.button === 1) {
      if (this.drag || this.spaceCharge) {
        this.cancelCharge(); // 蓄力时按右键 = 取消
        return;
      }
      this.orbiting = { x: e.clientX, y: e.clientY, button: e.button };
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0 || this.inMenu || this.isAI()) return;
    const m = this.match;
    if (m.state === 'placing') {
      this.updatePlacing();
      this.confirmPlacement();
      return;
    }
    if (m.state !== 'aiming' || this.stroke) return;
    if (this.view.preset !== 'cue') this.aimFromMouse();
    this.drag = { x: e.clientX, y: e.clientY, power: 0 };
    this.canvas.setPointerCapture(e.pointerId);
  }

  onPointerUp(e) {
    if (this.firstPerson) return this.fp.up(e);
    if (this.orbiting && e.button === this.orbiting.button) {
      this.orbiting = null;
      return;
    }
    // 多键同按时，左键松开不一定对应 button === 0 的 pointerup，所以“已无任何按键”也视为拖动结束
    if (this.drag && (e.button === 0 || e.buttons === 0)) {
      const p = this.drag.power;
      this.drag = null;
      if (p >= 0.03 && this.match.state === 'aiming') {
        this.aim.power = p;
        this.startStroke();
      } else {
        this.cancelCharge();
      }
    }
  }

  onKeyDown(e) {
    this.keys.add(e.code);
    this.sfx.unlock();
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    if (this.hud.helpOpen) {
      if (e.code === 'Escape' || e.code === 'KeyH') this.hud.toggleHelp(false);
      return;
    }
    if (this.inMenu) {
      if (e.code === 'Enter' && !e.repeat) this.startGame({ ...this.hud.menu });
      return;
    }
    if (this.match.isOver) return;
    if (this.firstPerson) {
      if (e.code === 'Tab') {
        e.preventDefault();
        if (!e.repeat) {
          if (this.fp.cursor) this.fp.engage();
          else this.fp.release();
          this.fp.hint();
        }
        return;
      }
      if (e.code === 'Space') return;
      if (e.code === 'KeyG') {
        this.guideDirty = true;
        this.fp.hint();
        return;
      }
      if (['KeyW','KeyA','KeyS','KeyD','KeyC','KeyQ','KeyE'].includes(e.code) &&
          (!this.canAdjust || !this.fp.enabled || this.fp.phase !== 'aiming')) return;
    }
    switch (e.code) {
      case 'KeyV':
        this.cycleView();
        break;
      case 'Digit1':
      case 'Digit2':
      case 'Digit3':
      case 'Digit4':
      case 'Digit5':
      case 'Digit6': {
        const p = VIEW_PRESETS[Number(e.code.slice(5)) - 1];
        if (p) this.setView(p.id);
        break;
      }
      case 'KeyH':
        this.hud.toggleHelp();
        break;
      case 'KeyM':
        this.toggleMute();
        break;
      case 'Escape':
        if (this.drag || this.spaceCharge) this.cancelCharge();
        else if (this.hud.helpOpen) this.hud.toggleHelp(false);
        else this.openMenu();
        break;
      case 'KeyW':
        this.nudgeTip(0, 0.1);
        break;
      case 'KeyS':
        this.nudgeTip(0, -0.1);
        break;
      case 'KeyA':
        this.nudgeTip(-0.1, 0);
        break;
      case 'KeyD':
        this.nudgeTip(0.1, 0);
        break;
      case 'KeyC':
        this.nudgeTip(-this.aim.tipX, -this.aim.tipY);
        break;
      case 'KeyQ':
        if (!this.isAI()) this.setElevation(Math.round((this.aim.elevation * 180) / Math.PI) - 5);
        break;
      case 'KeyE':
        if (!this.isAI()) this.setElevation(Math.round((this.aim.elevation * 180) / Math.PI) + 5);
        break;
      case 'Space':
        if (
          !e.repeat &&
          this.match.state === 'aiming' &&
          !this.isAI() &&
          !this.stroke &&
          !this.drag
        ) {
          this.spaceCharge = true;
          this.aim.power = 0;
        }
        break;
      default:
        break;
    }
  }

  onKeyUp(e) {
    this.keys.delete(e.code);
    if (this.firstPerson && e.code === 'KeyG') {
      this.guideDirty = true;
      this.fp.hint();
    }
    if (e.code === 'Space' && this.spaceCharge) {
      this.spaceCharge = false;
      if (this.aim.power >= 0.03 && this.match.state === 'aiming') this.startStroke();
      else this.cancelCharge();
    }
  }
}

window.game = new Game();
